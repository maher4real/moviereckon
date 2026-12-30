/** Legacy numeric posts and the new single-segment WordPress release slugs. */
export function isMovies4uPost(path: string) {
  return /^\/\d+-[^/]+\.html$/.test(path) ||
    /^\/[\w-]+-(?:(?:19|20)\d{2}|season-\d+|full-movie|web-series)(?:-[\w-]+)?\/$/i.test(path);
}
