// Literal names: class identifiers are renamed by minifiers, so `new.target.name` would yield e.g. 'r'.
export class ViewerError extends Error {
  override name = 'ViewerError';
}
export class UnsupportedTypeError extends ViewerError {
  override name = 'UnsupportedTypeError';
}
export class FileTooLargeError extends ViewerError {
  override name = 'FileTooLargeError';
}
export class ParseError extends ViewerError {
  override name = 'ParseError';
}
