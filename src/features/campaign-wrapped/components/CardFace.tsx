// One card of a Wrapped, as large as whatever it is put in. It is drawn from
// what it is given alone, so a picture or a video of it shows the same.

import type { CSSProperties, ReactNode } from 'react'
import { howNote } from '@shared/contracts/lineHow'
import type { CardBody, CardRow, HeroCard } from '@shared/contracts/madeWrapped'
import { exampleOf, type Told } from '@shared/wrapped/tell'
import { GROUNDS } from '../lib/grounds'
import { hasSheet, plural, voiceName } from '../lib/words'
import './story.css'

/** What was pressed on it: a guess, a vote, or whose card is open. */
export type Pressed = { picked: number | null; pick: (which: number) => void }

export function CardFace({ told: { kicker, headline, under, body, card, titled, graded }, at, picked, pick }: { told: Told; at: number } & Pressed) {
  const g = GROUNDS[at % GROUNDS.length]
  const beside = picture(body, card.kind, titled, graded, picked)
  const said = body.is === 'said'
  return (
    <article
      className="wrapped-card" data-card={card.kind} data-solo={!beside || undefined} aria-label={kicker}
      style={{ '--g': g.ground, '--i': g.ink, '--a': g.accent, '--s': g.second, '--d': g.faint } as CSSProperties}
    >
      <Doodles seed={at} />
      <div className="wrapped-words">
        <p className="wrapped-kicker">{said ? headline : kicker}</p>
        {said ? <TwoLines lines={body.lines} /> : <h2 data-long={headline.length > 70 || undefined}>{headline}</h2>}
        {under && <p className="wrapped-under">{under}</p>}
        {body.is === 'guess' && <Guess body={body} picked={picked} pick={pick} />}
        {body.is === 'vote' && <Vote body={body} picked={picked} pick={pick} />}
        {body.is === 'heroes' && body.heroes.length > 1 && (
          <div className="wrapped-who" role="group" aria-label="Whose card">
            {body.heroes.map((h, i) => (
              <button key={h.hero} type="button" aria-pressed={i === (picked ?? 0)} onClick={() => pick(i)}>{h.hero}</button>
            ))}
          </div>
        )}
        <p className="wrapped-source">{card.source}</p>
      </div>
      {beside && <div className="wrapped-picture">{beside}</div>}
    </article>
  )
}

function picture(body: CardBody, kind: Told['card']['kind'], titled: Told['titled'], graded: Told['graded'], picked: number | null): ReactNode {
  switch (body.is) {
    case 'numbers':
      return <Numbers numbers={body.numbers} />
    case 'rows': {
      // The worst of nothing but petty ones says nothing.
      const worse = body.rows.some((r) => r.gravest && r.gravest !== 'petty')
      return <><Bars rows={body.rows} said={kind === 'romance' ? (r) => `${r.count} tried, ${r.of} worked` : kind === 'attendance' ? (r) => `${r.count} of ${r.of}` : (r) => `${r.count.toLocaleString('en-GB')}${worse && r.gravest && graded(r.gravest) ? `, worst: ${graded(r.gravest)}` : ''}`} split={kind === 'romance'} /><Example of={body.events} /></>
    }
    case 'exchange':
      return hasSheet(body.lines) ? <Exchange lines={body.lines} /> : null
    case 'pegs':
      return body.sessions.length > 1 ? <Pegs sessions={body.sessions} /> : null
    case 'heroes':
      return <HeroSheet hero={body.heroes[picked ?? 0] ?? body.heroes[0]} titled={titled} />
    default:
      return null
  }
}

function Numbers({ numbers }: { numbers: { label: string; count: number }[] }) {
  return (
    <dl className="wrapped-numbers">
      {numbers.map((n) => (
        <div key={n.label}>
          <dd>{n.count.toLocaleString('en-GB')}</dd>
          <dt>{n.label}</dt>
        </div>
      ))}
    </dl>
  )
}

/** `split`: the part of each bar that is `of`. */
function Bars({ rows, said, split }: { rows: CardRow[]; said: (r: CardRow) => string; split: boolean }) {
  const most = Math.max(...rows.map((r) => r.count))
  return (
    <ul className="wrapped-bars" data-split={split || undefined}>
      {rows.slice(0, 8).map((r) => (
        <li key={r.name} data-most={r.count === most || undefined}>
          <span>{r.name}</span>
          <b>{said(r)}</b>
          <i style={{ width: `${(100 * r.count) / most}%` }}>{split && <u style={{ width: `${(100 * (r.of ?? 0)) / r.count}%` }} />}</i>
        </li>
      ))}
    </ul>
  )
}

/** One of the things that were counted, as it was said. */
function Example({ of }: { of: Extract<CardBody, { is: 'rows' }>['events'] }) {
  const line = exampleOf(of)
  return line && <p className="wrapped-example"><b>{voiceName(line.voice)}{howNote(line.how)}:</b> {line.text}</p>
}

function Exchange({ lines }: { lines: Extract<CardBody, { is: 'exchange' }>['lines'] }) {
  return (
    <div className="wrapped-sheet">
      <p className="wrapped-sheet-title">How it went</p>
      {lines.map((l, i) => (
        <p key={i} data-counted={l.counted || undefined}>
          <b>{voiceName(l.voice)}{howNote(l.how)}:</b> {l.text}
        </p>
      ))}
    </div>
  )
}

function TwoLines({ lines }: { lines: Extract<CardBody, { is: 'said' }>['lines'] }) {
  return (
    <div className="wrapped-two" data-many={lines.length > 2 || undefined}>
      {lines.map((l, i) => (
        <figure key={i}>
          <figcaption>{l.when}, {voiceName(l.voice)}</figcaption>
          <blockquote>“{l.text}”</blockquote>
        </figure>
      ))}
    </div>
  )
}

function HeroSheet({ hero: card, titled }: { hero: HeroCard; titled: Told['titled'] }) {
  const { hero, facts, quote } = card
  return (
    <div className="wrapped-sheet" data-hero key={hero}>
      <div className="wrapped-emblem">
        <h3>{titled(card)}</h3>
        <p>{hero}</p>
      </div>
      <ul>{facts.map((f) => <li key={f}>{f}</li>)}</ul>
      {quote && <blockquote>“{quote}”</blockquote>}
    </div>
  )
}

const ON_A_ROPE = 20
/** Each session a peg, and the rope hangs on those it was said in. */
function Pegs({ sessions }: { sessions: { name: string; count: number }[] }) {
  const ropes = Array.from({ length: Math.ceil(sessions.length / ON_A_ROPE) }, (_, i) => sessions.slice(i * ON_A_ROPE, (i + 1) * ON_A_ROPE))
  // Forty lines of dots is as much as anyone can look at.
  const gap = Math.max(56, Math.min(90, 280 / ropes.length))
  const most = Math.max(...sessions.map((s) => s.count))
  const record = sessions.findIndex((s) => s.count === most)
  const across = Math.min(ON_A_ROPE, sessions.length)
  return (
    <>
    <svg className="wrapped-pegs" viewBox={`0 0 360 ${ropes.length * gap + 14}`} role="img" aria-label={`Said in ${sessions.filter((s) => s.count).length} of ${plural(sessions.length, 'session')}`}>
      {ropes.map((rope, r) => {
        const y = r * gap + 34
        const x = (i: number) => 22 + (i * 316) / Math.max(1, across - 1)
        const on = rope.flatMap((s, i) => (s.count ? [x(i)] : []))
        const ends = [0, ...on, x(rope.length - 1) + 22]
        const line = ends.slice(1).reduce((d, to, i) => `${d}Q${(ends[i] + to) / 2} ${y + Math.min(26, (to - ends[i]) * 0.9)} ${to} ${y}`, `M0 ${y}`)
        return (
          <g key={r}>
            <path className="wrapped-rope" d={line} />
            <path className="wrapped-twist" d={line} />
            {rope.map((s, i) => {
              const isRecord = r * ON_A_ROPE + i === record && most > 1
              const number = s.name.match(/^Session (\d+)$/)?.[1]
              return (
                <g key={i}>
                  <circle cx={x(i)} cy={y} r={s.count ? 5 + (5 * s.count) / most : 3} data-on={s.count > 0 || undefined} />
                  {number && (i === 0 || isRecord || across <= 10) && <text x={x(i)} y={y - 15}>{number}</text>}
                </g>
              )
            })}
          </g>
        )
      })}
    </svg>
    <p className="wrapped-key">Each dot is a session. The bigger it is, the more it was said.</p>
    </>
  )
}

type Of<K extends CardBody['is']> = { body: Extract<CardBody, { is: K }> } & Pressed

function Guess({ body: { choices, sessions }, picked, pick }: Of<'guess'>) {
  const most = Math.max(...choices.map((c) => c.sessions))
  // In an order that gives nothing away: they come with the answer first.
  const shuffled = choices.map((c, i) => ({ ...c, i })).sort((a, b) => a.what.localeCompare(b.what))
  const answer = choices.findIndex((c) => c.sessions === most)
  return (
    <div className="wrapped-pick">
      {/* Not `disabled`, which would take the arrow keys from the story. */}
      {shuffled.map((c) => (
        <button key={c.what} type="button" aria-disabled={picked !== null} data-win={(picked !== null && c.i === answer) || undefined} aria-pressed={picked === c.i} onClick={() => picked === null && pick(c.i)}>
          {picked !== null && <i style={{ width: `${(100 * c.sessions) / sessions}%` }} />}
          <span>“{c.what}”</span>
          {picked !== null && <b>{plural(c.sessions, 'session')}</b>}
        </button>
      ))}
      <p role="status">{picked === null ? '' : picked === answer ? 'You know your table.' : `It was “${choices[answer].what}”.`}</p>
    </div>
  )
}

function Vote({ body: { nominees }, picked, pick }: Of<'vote'>) {
  return (
    <div className="wrapped-pick">
      {nominees.map((n, i) => (
        <button key={i} type="button" data-win={picked === i || undefined} aria-pressed={picked === i} onClick={() => pick(i)}>
          {picked === i && <i style={{ width: '100%' }} />}
          <span>{n.name}<small>{n.what}</small></span>
        </button>
      ))}
      <p role="status" className="wrapped-hint">{picked === null ? 'Argue it out, then press the winner.' : 'That’s settled, then.'}</p>
    </div>
  )
}

const DRAWINGS = [
  'M12 2l3 7 7 .5-5.5 4.5 2 7L12 17l-6.5 4 2-7L2 9.5 9 9z',
  'M12 2 21 7v10l-9 5-9-5V7zM12 2 7 9h10zM7 9l5 9 5-9M3 7l4 2M21 7l-4 2M3 17l9 1 9-1M12 18v4',
  'M12 12c0-2 3-2 3 1s-6 4-6-1 8-6 9 0-6 9-11 4',
  'M13 2 5 13h6l-2 9 9-13h-6z',
  'M3 12q3-8 6 0t6 0 6 0',
]
const PLACES = [[4, 20, 64], [93, 15, 78], [47, 12, 46], [3, 80, 84], [52, 84, 58], [94, 72, 60]]
function Doodles({ seed }: { seed: number }) {
  return (
    <div className="wrapped-doodles" aria-hidden="true">
      {PLACES.map(([x, y, size], i) => (
        <svg key={i} viewBox="0 0 24 24" style={{ left: `${x}%`, top: `${y}%`, width: size, transform: `translate(-50%, -50%) rotate(${((i * 47 + seed * 31) % 50) - 25}deg)` }}>
          <path d={DRAWINGS[(i + seed) % DRAWINGS.length]} />
        </svg>
      ))}
    </div>
  )
}
