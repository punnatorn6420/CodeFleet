import type { FileFlag, FilePatch } from '@adm/shared';
import { type MouseEvent, useMemo, useState } from 'react';
import { type Hunk, readPatch, type Row, sideBySide } from './diff.ts';
import { count } from './ui.tsx';

const FLAG: Record<FileFlag, { label: string; why: string }> = {
  SECRET: { label: 'ไฟล์ลับ', why: 'ชื่อไฟล์แบบนี้มักเก็บรหัสหรือค่าลับ ไม่ควรอยู่ใน Git' },
  UNEXPECTED: { label: 'นอกรายการ', why: 'ไม่อยู่ในไฟล์ที่ระบุไว้ว่าคาดว่าจะแก้' },
  DEPENDENCIES: { label: 'แพ็กเกจ', why: 'เปลี่ยนแพ็กเกจที่ติดตั้งหรือสคริปต์ของโปรเจกต์' },
  MIGRATION: { label: 'ฐานข้อมูล', why: 'อาจเปลี่ยนโครงสร้างหรือข้อมูลในฐานข้อมูล' },
  AUTOMATION: { label: 'ระบบอัตโนมัติ', why: 'เป็นไฟล์ที่ถูกรันเองได้ หรือเป็นคำสั่งที่ agent ทำตาม' },
};
export const Flags = ({ flags }: { flags: FileFlag[] }) => <>{flags.map((flag) => <span key={flag} title={FLAG[flag].why} className="rounded border border-warn/60 px-1.5 text-[12px] leading-5 whitespace-nowrap text-warn">{FLAG[flag].label}</span>)}</>;
export const Numbers = ({ added, removed }: { added: number | null; removed: number | null }) => (added === null ? null : <span className="font-mono text-[12.5px] whitespace-nowrap tabular-nums"><span className="text-good">+{count(added)}</span> <span className="text-bad">−{count(removed ?? 0)}</span></span>);
const CHANGE = { added: 'ไฟล์ใหม่', deleted: 'ลบ', renamed: 'เปลี่ยนชื่อ', changed: '' };
export function Name({ path }: { path: string }) {
  const cut = path.lastIndexOf('/') + 1;
  return <span className="min-w-0 font-mono text-[13px] wrap-anywhere"><span className="text-soft">{path.slice(0, cut)}</span>{path.slice(cut)}</span>;
}

/** Shown closed when it is longer than this. */
const LONG = 400;

/** The changes of a task, a box per file. `onPick` hears which line was clicked. */
export function DiffView({ files, onPick }: { files: FilePatch[]; onPick?: (path: string, line: number) => void }) {
  const [split, setSplit] = useState(() => localStorage.getItem('diff') !== 'unified');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
        <span className="flex items-center gap-3">{files.length} ไฟล์ <Numbers added={files.reduce((sum, { added }) => sum + (added ?? 0), 0)} removed={files.reduce((sum, { removed }) => sum + (removed ?? 0), 0)} />{onPick && <span className="text-soft max-md:hidden">กดเลขบรรทัดเพื่ออ้างถึงในข้อความ</span>}</span>
        <div className="flex rounded-md border border-line bg-panel p-0.5 max-lg:hidden" role="group" aria-label="แบบการแสดง">
          {([['สองฝั่ง', true], ['รวม', false]] as const).map(([label, on]) => <button key={label} type="button" aria-pressed={split === on} className={`rounded px-3 py-0.5 ${split === on ? 'bg-sunk font-medium' : 'text-soft'}`} onClick={() => (setSplit(on), localStorage.setItem('diff', on ? 'split' : 'unified'))}>{label}</button>)}
        </div>
      </div>
      {files.map((file) => (
        <File key={file.path} file={file} split={split} open={!(closed[file.path] ?? (file.change === 'deleted' || (file.added ?? 0) + (file.removed ?? 0) > LONG))} turn={(open) => setClosed((old) => ({ ...old, [file.path]: !open }))} onPick={onPick} />
      ))}
    </div>
  );
}

function File({ file, split, open, turn, onPick }: { file: FilePatch; split: boolean; open: boolean; turn: (open: boolean) => void; onPick?: (path: string, line: number) => void }) {
  const { path, oldPath, change, added, removed, flags, patch } = file;
  const hunks = useMemo(() => (open && patch ? readPatch(patch) : []), [open, patch]);
  function pick({ target }: MouseEvent) {
    const line = (target as HTMLElement).closest<HTMLElement>('[data-line]')?.dataset.line;
    if (line) onPick?.(path, Number(line));
  }
  return (
    <section className="min-w-0 overflow-clip rounded-lg border border-line bg-panel" aria-label={path}>
      <button type="button" aria-expanded={open} onClick={() => turn(!open)} className="sticky top-0 z-10 flex w-full flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-panel px-3 py-1.5 text-left">
        <span aria-hidden className={`text-soft transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
        <Name path={path} />
        {CHANGE[change] && <span className="text-[12px] text-soft">{CHANGE[change]}{oldPath && ` จาก ${oldPath}`}</span>}
        <Flags flags={flags} />
        <span className="ml-auto"><Numbers added={added} removed={removed} /></span>
      </button>
      {open && (patch === null ? <Nothing>ใหญ่เกินกว่าจะแสดงที่นี่ เปิดดูในโฟลเดอร์ของงาน</Nothing> : !hunks.length ? <Nothing>{added === null ? 'ไฟล์ไบนารี แสดงเป็นข้อความไม่ได้' : 'ไม่มีบรรทัดที่เปลี่ยน'}</Nothing> : (
        <div onClick={onPick && pick} className="overflow-x-auto font-mono text-[12.5px] leading-5" style={{ tabSize: 4 }}>
          {split && <Lines hunks={hunks} split pickable={Boolean(onPick)} className="max-lg:hidden" />}
          <Lines hunks={hunks} split={false} pickable={Boolean(onPick)} className={split ? 'lg:hidden' : ''} />
        </div>
      ))}
    </section>
  );
}
const Nothing = ({ children }: { children: string }) => <p className="px-4 py-3 text-soft">{children}</p>;

const TONE = { ' ': '', '+': 'bg-good/10', '-': 'bg-bad/10' };
const STRONG = { ' ': '', '+': 'bg-good/30', '-': 'bg-bad/30' };
function Text({ row }: { row: Row }) {
  if (!row.mark || row.mark[0] === row.mark[1]) return row.text || '\u200b';
  return <>{row.text.slice(0, row.mark[0])}<span className={`rounded-[2px] ${STRONG[row.kind]}`}>{row.text.slice(...row.mark)}</span>{row.text.slice(row.mark[1])}</>;
}
const cell = 'px-2 align-top';
const number = `${cell} w-12 select-none text-right text-soft tabular-nums`;
const words = `${cell} wrap-anywhere whitespace-pre-wrap`;
function Lines({ hunks, split, pickable, className }: { hunks: Hunk[]; split: boolean; pickable: boolean; className: string }) {
  const on = pickable ? 'cursor-pointer hover:text-ink' : '';
  return (
    <table className={`w-full table-fixed border-collapse ${className}`}>
      <colgroup>{split ? <><col className="w-12" /><col /><col className="w-12" /><col /></> : <><col className="w-12" /><col className="w-12" /><col className="w-5" /><col /></>}</colgroup>
      {hunks.map(({ within, from, rows }) => (
        <tbody key={`${from} ${rows.length}`}>
          <tr><td colSpan={4} className="bg-sunk px-3 py-0.5 text-[12px] text-soft">บรรทัด {from}{within && ` · ${within}`}</td></tr>
          {split
            ? sideBySide(rows).map(({ left, right }, index) => (
                <tr key={index}>
                  <td className={`${number} ${left ? TONE[left.kind] : 'bg-sunk/60'}`}>{left?.old}</td>
                  <td className={`${words} ${left ? TONE[left.kind] : 'bg-sunk/60'}`}>{left && <Text row={left} />}</td>
                  <td data-line={right?.now} className={`${number} border-l border-line ${right ? `${TONE[right.kind]} ${on}` : 'bg-sunk/60'}`}>{right?.now}</td>
                  <td className={`${words} ${right ? TONE[right.kind] : 'bg-sunk/60'}`}>{right && <Text row={right} />}</td>
                </tr>
              ))
            : rows.map((row, index) => (
                <tr key={index} className={TONE[row.kind]}>
                  <td className={number}>{row.old}</td>
                  <td data-line={row.now ?? undefined} className={`${number} ${row.now ? on : ''}`}>{row.now}</td>
                  <td className="align-top text-soft select-none">{row.kind}</td>
                  <td className={words}><Text row={row} /></td>
                </tr>
              ))}
        </tbody>
      ))}
    </table>
  );
}
