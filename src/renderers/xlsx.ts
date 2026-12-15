// placeholder: replaced by its renderer task
import { UnsupportedTypeError } from '../errors';
import type { Renderer } from '../types';

export default (async () => {
  throw new UnsupportedTypeError('xlsx renderer not implemented yet');
}) as Renderer;
