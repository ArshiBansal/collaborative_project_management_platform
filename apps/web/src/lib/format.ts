export function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");
}

export function prettyDate(date: string | null) {
  return date ? new Date(date).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
}

export function dateInputValue(date: string | null) {
  if (!date) return "";
  const parsed = new Date(date);
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  return `${parsed.getFullYear()}-${month}-${day}`;
}
