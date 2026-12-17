/**
 * The label the Upload panel offers before the user types one: the header's
 * Campaign and Session № boxes, joined the way the rest of the app titles a
 * session ("<campaign> — Session <n>"). Either half is left out when it is
 * blank, so an unnamed campaign still gets "Session 7".
 */
export function defaultSessionLabel(campaign: string, sessionNumber: number): string {
  const name = campaign.trim()
  const session =
    Number.isInteger(sessionNumber) && sessionNumber > 0 ? `Session ${sessionNumber}` : ''
  return [name, session].filter(Boolean).join(' — ')
}
