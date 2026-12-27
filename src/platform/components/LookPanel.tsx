// Settings, "Look & motion": the Desk look or the tabs before it, and Desk's two choices.
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { Choice, ReadingColoursChoice, useBackgroundMotion, useLookChoice } from '@/platform/desk'
import { DESK, LOOKS, LS_LOOK } from '@/platform/lib/look'

export function LookPanel() {
  const [look, chooseLook] = useLookChoice(LS_LOOK, LOOKS)
  const [motion, chooseMotion] = useBackgroundMotion()
  const desk = look === 'desk'
  return (
    <Card>
      <CardHeader>
        <CardTitle>Look &amp; motion</CardTitle>
        <CardDescription>These choices are kept in this browser, on this device only.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={desk}
            onChange={(e) => chooseLook(e.target.checked ? 'desk' : 'today')}
            className="mt-0.5 h-5 w-5 shrink-0"
          />
          <span>
            <strong className="block">Use the new look</strong>
            <span className="text-sm text-muted-foreground">
              A menu at the side, or along the bottom on a phone. Untick this to go back to the tabs Tomes had
              before. Your work is the same in both. The old tabs go in a later version.
            </span>
          </span>
        </label>
        {desk !== DESK && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3">
            <p className="min-w-0 flex-1 basis-60 text-sm">
              You will see it the next time you open Tomes. Showing it now reloads the page, so let a run or an upload
              finish first.
            </p>
            <Button onClick={() => window.location.reload()}>Show it now</Button>
          </div>
        )}
        {DESK && (
          <>
            <div className="space-y-2">
              <p>
                <strong className="block">Reading page</strong>
                <span className="text-sm text-muted-foreground">For long pages, such as the guides in Help.</span>
              </p>
              <ReadingColoursChoice />
            </div>
            <div className="space-y-2">
              <p>
                <strong className="block">Moving background</strong>
                <span className="text-sm text-muted-foreground">
                  It also stops by itself when your device asks for less motion.
                </span>
              </p>
              <Choice
                label="Moving background"
                options={[
                  ['on', 'On'],
                  ['off', 'Off'],
                ]}
                value={motion}
                onChoose={chooseMotion}
              />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
