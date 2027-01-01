/** Whether a recorded "METHOD /path" changes stored copies. Listing files is a POST too. */
export function isBackupWrite(sent: string) {
  return (
    /^(POST|PUT|PATCH|DELETE) \/(rest\/v1\/backup_copies|storage\/v1\/object)(\/|$)/.test(sent) &&
    !sent.startsWith('POST /storage/v1/object/list/')
  );
}
