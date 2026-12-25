import { randomUUID } from 'node:crypto'
import { copyFile } from 'node:fs/promises'
import path from 'node:path'
import type { Db } from './db.ts'
import { makeSampleClip } from './ffmpeg.ts'
import type { VideoStore } from './video.ts'

type Sample = [name: string, kind: 'movie' | 'series', genre: string, language: string, rating: string, colors: [string, string], synopsis: string, seasons?: number[]]

const samples: Sample[] = [
  ['Last Local', 'series', 'Thriller', 'Hindi', 'U/A 13+', ['#b3261e', '#1a0b12'], 'Six strangers board the last Mumbai local. Only five are on the CCTV.', [8, 6]],
  ['Chai at 5', 'series', 'Romance', 'Hindi', 'U', ['#c8742c', '#2a1208'], 'Two office rivals share the same tea stall every evening, and nothing else.', [10]],
  ['Wrong Number', 'movie', 'Comedy', 'Hindi', 'U', ['#1f8a70', '#06231d'], 'A breakup call reaches the wrong person, who has excellent advice.'],
  ['Zero Gravity Dosa', 'movie', 'Comedy', 'Tamil', 'U', ['#d99a1c', '#2b1a02'], 'The first cook in space has one minute before the batter escapes.'],
  ['The Lift', 'movie', 'Horror', 'English', 'U/A 16+', ['#3d3f58', '#07070d'], 'The building has nine floors. The lift stops at ten.'],
  ['Neon Kabaddi', 'series', 'Action', 'Telugu', 'U/A 13+', ['#6a2bd9', '#0d0524'], 'An underground league where every raid settles a debt.', [12]],
  ['Letters to Amma', 'movie', 'Drama', 'Malayalam', 'U', ['#2d6f9e', '#071a29'], 'A son finally posts the letters he never sent.'],
  ['Dead Drop', 'series', 'Thriller', 'English', 'U/A 16+', ['#0f6b6b', '#031616'], 'A courier opens the one parcel she was told not to.', [9]],
  ['Monsoon Wedding Crashers', 'series', 'Comedy', 'Punjabi', 'U/A 7+', ['#c22f6e', '#2a0617'], 'Two hungry students. One wedding season. Zero invitations.', [7]],
  ['Second Innings', 'movie', 'Drama', 'Hindi', 'U', ['#3f7d2c', '#0c1c07'], 'A retired umpire is asked to judge one last street match.'],
  ['Room 404', 'series', 'Horror', 'Hindi', 'U/A 16+', ['#7a1f3d', '#12040a'], 'The hostel room that does not appear on the map.', [6]],
  ['Golden Hour', 'movie', 'Romance', 'Bengali', 'U', ['#e0673a', '#2c0f08'], 'They have until sunset to say it.'],
]

/** Local development only. Adds made-up titles once, so the app has something to show. */
export async function addSampleTitles(db: Db) {
  // Sign in as publisher@test.dev to try the publisher screens.
  await db.query(
    `INSERT INTO users (google_sub, email, name, role) VALUES ('dev:publisher@test.dev', 'publisher@test.dev', 'publisher', 'publisher')
     ON CONFLICT (google_sub) DO NOTHING`,
  )
  await db.tx(async (query) => {
    const [publisher] = await query(
      `INSERT INTO users (google_sub, email, name, role) VALUES ('sample-publisher', 'sample@example.com', 'Sample Studio', 'publisher')
       ON CONFLICT (google_sub) DO NOTHING RETURNING id`,
    )
    if (!publisher) return
    for (const [i, [name, kind, genre, language, rating, colors, synopsis, seasons]] of samples.entries()) {
      const [title] = await query(
        `INSERT INTO titles (publisher_id, kind, name, synopsis, genre, language, age_rating, poster_colors, status, featured, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'live', $9, now() - make_interval(hours => $10)) RETURNING id`,
        [publisher.id, kind, name, synopsis, genre, language, rating, colors, i % 3 === 0, i * 7],
      )
      for (const [s, count] of (seasons ?? [1]).entries()) {
        for (let n = 1; n <= count; n++) {
          await query(
            'INSERT INTO episodes (title_id, season, number, name, duration_ms, is_free, status) VALUES ($1, $2, $3, $4, $5, $6, \'live\')',
            [title!.id, s + 1, n, kind === 'movie' ? name : `Episode ${n}`, 42000 + ((i * 7 + n * 5) % 19) * 1000, kind === 'movie' || (s === 0 && n <= 2)],
          )
        }
      }
    }
  })
}

/** Local development only. Prices to try the plan screens with. */
export async function addSamplePlans(db: Db) {
  await db.query(`INSERT INTO plans (period, amount) SELECT * FROM (VALUES ('monthly', 9900), ('yearly', 79900)) v WHERE NOT EXISTS (SELECT 1 FROM plans)`)
}

const cover = (name: string) => path.join(import.meta.dirname, '../sample', `${name.toLowerCase().replaceAll(' ', '-')}.jpg`)

/** Local development only. Gives sample titles their covers, and remakes clips that were made before there were covers. */
export async function addSampleCovers(db: Db, videos: VideoStore) {
  const titles = await db.query(
    `SELECT t.id, t.name FROM titles t JOIN users p ON p.id = t.publisher_id
     WHERE p.google_sub = 'sample-publisher' AND t.poster_url IS NULL`,
  )
  for (const t of titles) {
    const file = `${randomUUID()}.jpg`
    await copyFile(cover(t.name), path.join(videos.posterDir, file))
    const old = await db.tx(async (query) => {
      const episodes = await query('SELECT video_key FROM episodes WHERE title_id = $1 AND video_key IS NOT NULL', [t.id])
      await query('DELETE FROM video_jobs WHERE episode_id IN (SELECT id FROM episodes WHERE title_id = $1)', [t.id])
      await query('UPDATE episodes SET video_key = NULL WHERE title_id = $1', [t.id])
      await query('UPDATE titles SET poster_url = $2 WHERE id = $1', [t.id, `/posters/${file}`])
      return episodes
    })
    for (const e of old) await videos.remove(e.video_key)
  }
}

/** Local development only. Gives sample episodes a made-up clip, through the real conversion: the free ones, and two locked ones per series. */
export async function addSampleVideos(db: Db, videos: VideoStore) {
  const episodes = await db.query(
    `SELECT * FROM (
       SELECT e.id, e.season, e.number, e.duration_ms, e.is_free, e.video_key, t.name, t.published_at,
         row_number() OVER (PARTITION BY t.id, e.is_free ORDER BY e.season, e.number) AS place
       FROM episodes e JOIN titles t ON t.id = e.title_id JOIN users p ON p.id = t.publisher_id
       WHERE p.google_sub = 'sample-publisher') e
     WHERE (is_free OR place <= 2) AND video_key IS NULL AND NOT EXISTS (SELECT 1 FROM video_jobs j WHERE j.episode_id = e.id)
     ORDER BY published_at DESC, season, number`,
  )
  for (const [i, e] of episodes.entries()) {
    const file = videos.newUploadPath() + '.mp4'
    await makeSampleClip(file, {
      cover: cover(e.name),
      seconds: e.duration_ms / 1000,
      tone: 180 + (i % 8) * 40,
    })
    await videos.add(e.id, file)
    videos.kick()
    await videos.idle()
  }
}
