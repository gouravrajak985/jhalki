import type { SendFile } from './api'

export const sendFile: SendFile = async (url, file, headers, onProgress) => {
  const body = file.webFile ?? (await (await fetch(file.uri)).blob())
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value)
    xhr.setRequestHeader('content-type', file.type)
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
    xhr.onload = () => resolve({ status: xhr.status, body: xhr.responseText })
    xhr.onerror = () => reject(new Error('Upload failed'))
    xhr.send(body)
  })
}
