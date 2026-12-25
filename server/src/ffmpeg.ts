import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { ApiError } from './errors.ts'

const run = promisify(execFile)
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg'
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe'

export const MAX_SECONDS = 60
/** Phones often record a "60 second" clip a few frames long. The extra is cut off. */
const GRACE_SECONDS = 0.5

/** Timeline pictures, packed into sheets. The app cuts single pictures out of a sheet. */
export const PREVIEW = { perSecond: 5, columns: 10, rows: 10, width: 108, height: 192 }

const SIZES = [
  { width: 360, kbps: 700 },
  { width: 540, kbps: 1400 },
  { width: 720, kbps: 2600 },
  { width: 1080, kbps: 4800 },
]

/** The upload itself is the problem, so trying again will not help. The message is shown to the publisher. */
export class VideoRejected extends Error {}

// Uploads are untrusted. Only real video files are opened: a playlist disguised as a
// video could otherwise make ffmpeg read other files or web addresses.
const SAFE_INPUT = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm']

export async function inspect(file: string) {
  let info: any
  try {
    const { stdout } = await run(
      FFPROBE,
      ['-v', 'error', ...SAFE_INPUT, '-show_format', '-show_streams', '-of', 'json', file],
      { timeout: 60_000, maxBuffer: 4 << 20 },
    )
    info = JSON.parse(stdout)
  } catch (err: any) {
    if (err.code === 'ENOENT') throw err // ffprobe is not installed: our problem, not the publisher's.
    throw new VideoRejected('This file could not be read. Upload an MP4, MOV or WebM video.')
  }
  const video = info.streams.find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  if (!video) throw new VideoRejected('This file has no video in it.')

  const seconds = Number(info.format.duration ?? video.duration)
  if (!(seconds > 0)) throw new VideoRejected('The length of this video could not be read. Export it again and retry.')
  if (seconds > MAX_SECONDS + GRACE_SECONDS) {
    throw new VideoRejected(`This video is ${Math.ceil(seconds)} seconds long. The limit is ${MAX_SECONDS} seconds.`)
  }
  // Phones store vertical video sideways with a rotation note.
  const rotation = Number(video.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation ?? 0)
  const sideways = Math.abs(rotation) % 180 === 90
  const width: number = sideways ? video.height : video.width
  const height: number = sideways ? video.width : video.height
  if (width >= height) throw new VideoRejected('This video is not vertical. Upload a tall video, such as 1080 x 1920.')

  return {
    seconds: Math.min(seconds, MAX_SECONDS),
    width,
    height,
    hasAudio: info.streams.some((s: any) => s.codec_type === 'audio'),
  }
}

/** Writes the stream, timeline sheets and poster frame into outDir. */
export async function convert(file: string, outDir: string) {
  const info = await inspect(file)
  const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2)
  let sizes = SIZES.filter((s) => s.width <= info.width)
  if (!sizes.length) sizes = [{ ...SIZES[0]!, width: even(info.width) }]

  const ffmpeg = (args: string[]) =>
    run(FFMPEG, ['-v', 'error', '-nostdin', '-y', ...SAFE_INPUT, '-i', file, '-t', String(MAX_SECONDS), ...args], {
      timeout: 10 * 60_000,
      maxBuffer: 4 << 20,
      cwd: outDir,
    })

  const split = `[0:v:0]fps='min(30,source_fps)',split=${sizes.length}${sizes.map((_, i) => `[s${i}]`).join('')}`
  const scales = sizes.map((s, i) => `[s${i}]scale=${s.width}:-2,setsar=1,format=yuv420p[v${i}]`)
  await ffmpeg([
    '-filter_complex', [split, ...scales].join(';'),
    ...sizes.flatMap((s, i) => [
      '-map', `[v${i}]`,
      `-b:v:${i}`, `${s.kbps}k`, `-maxrate:v:${i}`, `${Math.round(s.kbps * 1.2)}k`, `-bufsize:v:${i}`, `${s.kbps * 2}k`,
      ...(info.hasAudio ? ['-map', '0:a:0'] : []),
    ]),
    '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high',
    // A key frame every 2 seconds in every size, so quality can switch and seeking is quick.
    '-force_key_frames', 'expr:gte(t,n_forced*2)', '-sc_threshold', '0',
    ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000'] : []),
    '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_flags', 'independent_segments',
    '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init_%v.mp4', '-hls_segment_filename', 'v%v_%03d.m4s',
    '-master_pl_name', 'master.m3u8',
    '-var_stream_map', sizes.map((_, i) => (info.hasAudio ? `v:${i},a:${i}` : `v:${i}`)).join(' '),
    'v%v.m3u8',
  ])

  const { perSecond, columns, rows, width, height } = PREVIEW
  await ffmpeg([
    '-an', '-vf',
    `fps=${perSecond},scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:-1:-1,setsar=1,tile=${columns}x${rows}`,
    '-q:v', '5', '-start_number', '0', 'preview_%d.jpg',
  ])
  await ffmpeg(['-ss', String(Math.min(1, info.seconds / 2)), '-frames:v', '1', '-vf', 'scale=540:-2,setsar=1', '-q:v', '4', 'poster.jpg'])

  return {
    durationMs: Math.max(1, Math.round(info.seconds * 1000)),
    previewCount: Math.max(1, Math.floor(info.seconds * perSecond)),
  }
}

/** Any uploaded picture becomes a 3:4 JPEG, cropped to fill. */
export async function makePoster(file: string, out: string) {
  try {
    await run(
      FFMPEG,
      ['-v', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file', '-format_whitelist', 'jpeg_pipe,png_pipe,webp_pipe', '-i', file,
        '-frames:v', '1', '-vf', 'scale=900:1200:force_original_aspect_ratio=increase,crop=900:1200,setsar=1', '-q:v', '4', out],
      { timeout: 60_000 },
    )
  } catch (err: any) {
    if (err.code === 'ENOENT') throw err
    throw new ApiError(400, 'BAD_IMAGE', 'This picture could not be read. Use a JPG, PNG or WebP file.')
  }
}

/** Local development only: a vertical clip that moves slowly across a cover picture. */
export async function makeSampleClip(file: string, o: { cover: string; seconds: number; tone: number }) {
  await run(
    FFMPEG,
    [
      '-v', 'error', '-nostdin', '-y',
      '-loop', '1', '-framerate', '24', '-t', String(o.seconds), '-i', o.cover,
      '-f', 'lavfi', '-i', `sine=frequency=${o.tone}:beep_factor=2:duration=${o.seconds}`,
      '-vf', `scale=960:1280,crop=540:960:(iw-ow)*t/${o.seconds}:(ih-oh)*(1-t/${o.seconds})`,
      '-af', 'volume=0.08', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
    ],
    { timeout: 5 * 60_000 },
  )
}
