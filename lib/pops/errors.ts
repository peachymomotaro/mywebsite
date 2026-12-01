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

export class PopsForbiddenError extends Error {
  constructor(scope: string) {
    super(`This credential lacks the ${scope} scope.`);
    this.name = "PopsForbiddenError";
  }
}
