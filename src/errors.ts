export class ViewerError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}
export class UnsupportedTypeError extends ViewerError {}
export class FileTooLargeError extends ViewerError {}
export class ParseError extends ViewerError {}
