import { MAX_UPLOAD_MB, type Upload } from "@agentic-ops/shared";
import { remote } from "../state/backend";

/** Sends a file to the server, to go with a message later. Tells how much is there on the way, from 0 to 1. */
export function upload(file: File, onProgress: (part: number) => void): Promise<Upload> {
  if (!remote) return Promise.resolve({ id: crypto.randomUUID(), name: file.name, sizeBytes: file.size });
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return Promise.reject(new Error(`${file.name} is over ${MAX_UPLOAD_MB} MB.`));
  return new Promise((resolve, reject) => {
    // Fetch does not tell how far an upload is.
    const request = new XMLHttpRequest();
    const failed = () => reject(new Error((request.response as { error?: string } | null)?.error ?? `${file.name} could not be uploaded.`));
    request.open("POST", `/api/uploads?name=${encodeURIComponent(file.name)}`);
    request.responseType = "json";
    request.setRequestHeader("content-type", "application/octet-stream");
    request.upload.onprogress = ({ loaded, total }) => onProgress(total ? loaded / total : 0);
    request.onload = () => (request.status === 200 ? resolve(request.response as Upload) : failed());
    request.onerror = failed;
    request.send(file);
  });
}
