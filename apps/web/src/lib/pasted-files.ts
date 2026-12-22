/**
 * LP-498: the pictures in a paste, or none when the paste is really text. Word and Excel put a
 * picture of the copied words beside them (plain text and HTML together): that stays text. A file
 * copied from the computer brings its name as plain text alone, and is still a file.
 */
export function pastedImages(data: Pick<DataTransfer, 'files' | 'getData'>): File[] {
  const images = [...data.files].filter((file) => file.type.startsWith('image/'));
  if (images.length && data.getData('text/plain').trim() && data.getData('text/html').trim()) return [];
  return images;
}
