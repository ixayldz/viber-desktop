// `glob:pnpm test *` is how a rule is stored. People read `pnpm test *`.
export const patternText = (match: string) => match.replace(/^(?:glob|exact):/, '');
