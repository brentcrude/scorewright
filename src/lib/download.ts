export function downloadFile(fileName: string, data: string | Uint8Array, mimeType: string): void {
  let blob: Blob;
  if (typeof data === 'string') {
    blob = new Blob([data], { type: mimeType });
  } else {
    const copy = new Uint8Array(data.length);
    copy.set(data);
    blob = new Blob([copy.buffer], { type: mimeType });
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
