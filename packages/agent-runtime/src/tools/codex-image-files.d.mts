export function readImage(
  root: string,
  file: string,
  attachments?: string[],
): { bytes: Buffer; type: string }
export function decodeImage(data: string): Buffer
export function saveImage(workspace: string, bytes: Buffer): string
export function imageType(bytes: Buffer): string
export const maxImageBytes: number
