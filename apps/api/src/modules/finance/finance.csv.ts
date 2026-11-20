/**
 * Escape one CSV cell and neutralize spreadsheet formula injection.
 *
 * Text beginning with a spreadsheet formula marker is prefixed with an
 * apostrophe before CSV quoting. This keeps exported user-controlled values
 * inert when opened in common spreadsheet applications.
 */
export function escapeCsvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[\\t\\r ]*[=+\\-@]/.test(text)) text = `'${text}`;
  return /[",\\n\\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
