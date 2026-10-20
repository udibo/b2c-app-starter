/** A note as the pages show it. */
export interface Note {
  id: string;
  title: string;
  body: string;
  published: boolean;
}

/** The page path of a note. */
export function notePath(noteId: string): string {
  return `/notes/${encodeURIComponent(noteId)}`;
}

/** The API path of a note, or of one of its actions. */
export function noteApiPath(noteId: string, action = ""): string {
  return `/api/notes/${encodeURIComponent(noteId)}${action}`;
}
