declare module "*?raw" {
  const text: string;
  export default text;
}
interface ImportMeta {
  glob(pattern: string): Record<string, () => Promise<unknown>>;
}
