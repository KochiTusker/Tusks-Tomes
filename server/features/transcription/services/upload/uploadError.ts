/** A refused upload: the message is written for the person uploading, and
 *  `status` is what the route answers with. `logged` is the log's wording, for a
 *  message that names a file. */
export class UploadError extends Error {
  readonly status: number
  readonly logged?: string
  constructor(message: string, status: number, logged?: string) {
    super(message)
    this.name = 'UploadError'
    this.status = status
    this.logged = logged
  }
}

export const NO_ROOM_MESSAGE =
  'There is not enough free disk space for this upload. Free some space and try again.'
