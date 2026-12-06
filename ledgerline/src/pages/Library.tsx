import { useState } from "react";
import { lineUsage, num } from "../engine/calc";
import { fromLibrary, toLibrary } from "../engine/factory";
import type { Item, LibraryItem } from "../engine/types";
import { useStore } from "../store";
import { DeleteButton, Empty, fmt, Head, useModel, useNotify, useUpdate } from "../ui/kit";

const libRate = (li: LibraryItem) => li.build.reduce((a, b) => a + lineUsage(b as any) * (1 + num(b.waste) / 100) * num(b.res.rate), 0);

export default function Library() {
  const { p } = useModel();
  const update = useUpdate();
  const notify = useNotify();
  const { library, setLibrary } = useStore();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const f = q.trim().toLowerCase();
  const list = library.filter((li) => !f || `${li.code} ${li.desc} ${li.category}`.toLowerCase().includes(f));
  const cats = [...new Set(list.map((l) => l.category))].sort();
  const d = p.settings.dec;
  const saveAll = () => {
    const priced = p.items.filter((i): i is Item => i.kind === "item" && i.build.length > 0);
    setLibrary((l) => [...l, ...priced.map((i) => toLibrary(p, i, p.settings.name))]);
    notify(`Saved ${priced.length} priced items to the library`);
  };
  return (
    <>
      <Head eyebrow="Shared across all estimates in this browser" title="Item library">
        <input aria-label="Search library" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 200 }} />
        <button onClick={saveAll}>Save all priced items from this estimate</button>
      </Head>
      {!library.length ? <Empty title="The library is empty">Save a priced item from its Details tab on the BOQ page, or save every priced item from this estimate. Inserting a library item brings its build-up and resources into the open estimate; resources with a matching code are reused.</Empty> : (
        <div className="stack">
          {cats.map((cat) => (
            <div key={cat}>
              <div className="eyebrow" style={{ marginBottom: 6 }}>{cat}</div>
              <div className="scroll">
                <table>
                  <thead><tr><th>Code</th><th>Description</th><th>Unit</th><th className="num">Lines</th><th className="num">Cost rate at saved rates</th><th></th></tr></thead>
                  <tbody>
                    {list.filter((l) => l.category === cat).map((li) => [
                      <tr key={li.id} className={open === li.id ? "sel" : ""}>
                        <td style={{ width: 100 }}>{li.code}</td><td>{li.desc}</td><td>{li.unit}</td><td className="num">{li.build.length}</td><td className="num">{fmt(libRate(li), d)}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button className="ghost" onClick={() => setOpen(open === li.id ? null : li.id)}>{open === li.id ? "Hide" : "Build-up"}</button>
                          <button onClick={() => { update((x) => { x.items.push(fromLibrary(x, li)); }); notify("Inserted at the end of the BOQ"); }}>Insert</button>
                          <DeleteButton onDelete={() => setLibrary((l) => l.filter((x) => x.id !== li.id))} />
                        </td>
                      </tr>,
                      open === li.id && <tr key={li.id + "b"}><td></td><td colSpan={5}>
                        <table><tbody>{li.build.map((b) => <tr key={b.id}><td>{b.res.code}</td><td>{b.res.desc}</td><td>{b.res.type}</td><td className="num">{fmt(lineUsage(b as any), 4)} {b.res.unit}</td><td className="num">@ {fmt(num(b.res.rate), d)} {b.res.currency}</td><td className="num">waste {String(b.waste || 0)}%</td></tr>)}</tbody></table>
                      </td></tr>
                    ])}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          {!list.length && <p className="muted">Nothing matches “{q}”.</p>}
        </div>
      )}
    </>
  );
}
