/**
 * The signing loop as a sequence diagram: two lifelines, the air gap between
 * them, and the four steps in the order they happen. It replaces a pair of
 * cards with arrows between them, which said the same thing in the shape of
 * every product page.
 *
 * Each label is real text, so it is read in order by a screen reader and
 * found by search; the arrows and the gap are decoration.
 */
export function SigningSequence() {
  return (
    <figure className="sequence">
      <svg viewBox="0 0 470 330" role="img" aria-labelledby="sequence-title">
        <title id="sequence-title">
          The signing loop: your computer sends the unsigned transaction to nullroute as a QR code,
          you read it on the device and sign, and the signed transaction comes back as a QR code to
          be broadcast from your computer.
        </title>
        <defs>
          <pattern
            id="sequence-hatch"
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line x1="0" y1="0" x2="0" y2="6" className="sequence-hatch" />
          </pattern>
        </defs>
        <text className="sequence-label" x="40" y="14" textAnchor="middle">
          ONLINE
        </text>
        <text className="sequence-actor" x="40" y="34" textAnchor="middle">
          Computer
        </text>
        <text className="sequence-label" x="300" y="14" textAnchor="middle">
          OFFLINE
        </text>
        <text className="sequence-actor" x="300" y="34" textAnchor="middle">
          nullroute
        </text>
        <rect className="sequence-gap" x="150" y="48" width="40" height="262" />
        <text className="sequence-label" x="170" y="326" textAnchor="middle">
          AIR GAP
        </text>
        <line className="sequence-life" x1="40" y1="48" x2="40" y2="310" />
        <line className="sequence-life" x1="300" y1="48" x2="300" y2="310" />

        <rect className="sequence-act" x="34" y="62" width="12" height="40" />
        <path className="sequence-msg" d="M46 92H292" />
        <path className="sequence-arrow" d="M294 92l-9-4.5v9z" />
        <text className="sequence-text" x="54" y="82">
          1&#8194;Unsigned, as a QR code
        </text>

        <rect className="sequence-act" x="294" y="104" width="12" height="122" />
        <text className="sequence-text" x="316" y="132">
          2&#8194;You read every
        </text>
        <text className="sequence-text" x="316" y="150">
          output and the fee
        </text>
        <text className="sequence-text" x="316" y="168">
          on its screen, then
        </text>
        <text className="sequence-text" x="316" y="186">
          you sign
        </text>

        <path className="sequence-msg" d="M294 246H48" />
        <path className="sequence-arrow" d="M46 246l9-4.5v9z" />
        <text className="sequence-text" x="286" y="236" textAnchor="end">
          3&#8194;Signed, as a QR code
        </text>

        <rect className="sequence-act" x="34" y="256" width="12" height="40" />
        <text className="sequence-text" x="54" y="282">
          4&#8194;Broadcast from here
        </text>
      </svg>
    </figure>
  )
}
