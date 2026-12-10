import { ConnectError } from "@connectrpc/connect";
import {
  ErrorDetailSchema,
  ErrorReason,
} from "./gen/datamorph/common/v1/errors_pb";

export class AppError extends Error {
  constructor(
    cause: ConnectError,
    readonly reason: ErrorReason,
    readonly metadata: Readonly<Record<string, string>>,
  ) {
    super(cause.rawMessage, { cause });
    this.name = "AppError";
  }

  static from(error: unknown): AppError {
    const cause = ConnectError.from(error);
    const [detail] = cause.findDetails(ErrorDetailSchema);
    return new AppError(
      cause,
      detail?.reason ?? ErrorReason.ERROR_REASON_UNSPECIFIED,
      detail?.metadata ?? {},
    );
  }
}
