import { File, UploadType } from 'expo-file-system'
import type { SendFile } from './api'

/** Streams the file from the phone's storage, so a large video never has to fit in memory. */
export const sendFile: SendFile = (url, file, headers, onProgress) =>
  new File(file.uri).upload(url, {
    httpMethod: 'PUT',
    uploadType: UploadType.BINARY_CONTENT,
    mimeType: file.type,
    headers: { ...headers, 'content-type': file.type },
    onProgress: (p) => p.totalBytes > 0 && onProgress(p.bytesSent / p.totalBytes),
  })
