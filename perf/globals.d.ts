// k6 provides console like a browser does; @types/k6 leaves it out.
declare const console: { log(...args: unknown[]): void; warn(...args: unknown[]): void; error(...args: unknown[]): void };
