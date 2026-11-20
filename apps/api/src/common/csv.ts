/**
 * Escape one CSV cell and neutralize spreadsheet formula injection.
 *
 * CSV quoting protects the grid structure; the apostrophe prefix keeps
 * user-controlled formula-like text inert in common spreadsheet programs.
 */
export function escapeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[\t\r ]*[=+\-@]/.test(text)) text = \`'\${text}\`;
  return /[",\n\r]/.test(text) ? \`"\${text.replace(/"/g, '""')}"\` : text;
}
