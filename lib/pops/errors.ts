export class PopsNotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "PopsNotFoundError";
  }
}

export class PopsConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PopsConflictError";
  }
}
