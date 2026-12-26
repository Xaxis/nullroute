import { DocSection } from './DocPage'
import { AssemblingBuild } from './drawing/Moving'
import { partsFrame } from '../lib/drawing/scenes'
import { PARTS } from '../lib/docs'
import { readParts } from '../lib/status'

/** Which balloon on the parts drawing each README row is. */
const ITEM: Record<string, number> = { Screen: 1, Board: 2, Storage: 3, Camera: 4, Dice: 5 }

/**
 * The bill of materials, keyed to the balloons on the exploded view, on the
 * install chapter's page about what you need. That page sent a reader to
 * the README for prices while the parts list sat on the front page; now the
 * page a builder reads has it. The rows and prices are the README's, read
 * at build time, so the total can be added up rather than taken on trust.
 */
export function PartsList() {
  const { parts, cost } = readParts()
  const items = parts
    .map((part) => ({ ...part, item: ITEM[part.part] }))
    .sort((a, b) => (a.item ?? 99) - (b.item ?? 99))
  return (
    <DocSection id={PARTS.id} title={PARTS.title}>
      <p>
        The parts below come to roughly {cost} at the prices listed, checked on 19 December 2026.
        Nothing needs soldering.
      </p>
      <div className="bom">
        <figure className="bom-figure">
          <AssemblingBuild initial={partsFrame(1).prims} />
          <figcaption>
            The reference build from behind, apart. Board dimensions from Raspberry Pi&rsquo;s
            drawing of the Pi&nbsp;5, in millimetres.
          </figcaption>
        </figure>
        <table className="bom-table">
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Part</th>
              <th scope="col">Price</th>
            </tr>
          </thead>
          <tbody>
            {items.map((part) => (
              <tr key={part.part}>
                <td className="bom-item">
                  {part.item === undefined ? (
                    <span className="bom-none" aria-hidden="true">
                      &ndash;
                    </span>
                  ) : (
                    <span className="balloon-key">{part.item}</span>
                  )}
                </td>
                <td>
                  <span className="bom-part">{part.what}</span>
                  <span className="bom-kind">{part.part}</span>
                </td>
                <td className="bom-price">{part.price}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </DocSection>
  )
}
