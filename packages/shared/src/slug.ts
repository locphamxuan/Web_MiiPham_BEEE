/** Vietnamese-aware slugify: "Sữa rửa mặt Đẹp" -> "sua-rua-mat-dep" */
export function slugify(input: string): string {
  const dashed = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replaceAll('đ', 'd')
    .replaceAll('Đ', 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  return trimDashes(dashed);
}

/** Strips leading/trailing "-" without a backtracking-prone regex (runs collapsed above, so at most one each side). */
function trimDashes(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s[start] === '-') start++;
  while (end > start && s[end - 1] === '-') end--;
  return s.slice(start, end);
}
