/**
 * The reason of a {@link PromptuariumError}.
 *
 * - `ABOVE_ROOT`: the stream navigates above the root (an Up chunk at the root level).
 * - `UNEXPECTED_END`: the stream ends inside a payload.
 * - `LIMIT_EXCEEDED`: the stream exceeds a limit of the {@link DecodeOptions}.
 * - `INVALID_FORMAT`: the tree is not a file of the serializer format, or not of the expected signature.
 * - `UNSUPPORTED_VALUE`: the serializer can not store the value.
 * - `INVALID_OPERATION`: a tree operation would break the tree (e.g. a cycle), or the arguments contradict each other.
 */
export type PromptuariumErrorCode =
  | 'ABOVE_ROOT'
  | 'UNEXPECTED_END'
  | 'LIMIT_EXCEEDED'
  | 'INVALID_FORMAT'
  | 'UNSUPPORTED_VALUE'
  | 'INVALID_OPERATION';

/**
 * An invalid stream or file, an exceeded limit, a value that can not be stored, or an invalid tree operation.
 */
export class PromptuariumError extends Error {
  /** The reason of the error. */
  readonly code: PromptuariumErrorCode;

  constructor(code: PromptuariumErrorCode, message: string) {
    super(message);
    this.name = 'PromptuariumError';
    this.code = code;
  }
}
