const NAME_PARTICLES = ["del", "las", "los", "san", "santa", "von", "van"];

const wordsOf = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

export function namesThirdParty(draft: string, customer: string, names: string[]): boolean {
  const words = wordsOf(draft);
  const text = ` ${words.join(" ")} `;
  const own = wordsOf(customer);
  return names.some((name) => {
    const parts = wordsOf(name);
    const others = parts.filter((part) => !own.includes(part));
    if (!others.length) return false;
    return (
      text.includes(` ${parts.join(" ")} `) ||
      others.some((part) => part.length > 2 && !NAME_PARTICLES.includes(part) && words.includes(part))
    );
  });
}
