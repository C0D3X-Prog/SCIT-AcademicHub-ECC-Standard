import { jsPDF } from 'jspdf';
import {
  ALL_SCHEDULE_DAYS,
  formatScheduleSlot,
  TimetableBlock,
  TimetableEntryInput,
  TimetableGridModel,
} from './schedule';

export interface ScheduleExportContext {
  title: string;
  bannerSubtitle: string;
  semester: string;
  academicYear: string;
  departmentCode?: string;
  secondaryColumnLabel: 'ROOM' | 'INSTRUCTOR' | 'TEACHER';
  entries: TimetableEntryInput[];
  grid: TimetableGridModel;
  scheduledCount: number;
  pendingCount: number;
  exportedAt?: Date;
}

export function buildScheduleExportFilename(
  ctx: Pick<ScheduleExportContext, 'semester' | 'academicYear' | 'bannerSubtitle'>,
  extension: 'csv' | 'pdf'
): string {
  const cleanPart = (raw: string) =>
    raw
      .trim()
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);

  const parts = [
    'SCIT_Schedule',
    cleanPart(ctx.semester),
    `AY_${cleanPart(ctx.academicYear)}`,
    cleanPart(ctx.bannerSubtitle),
  ].filter(Boolean);

  return `${parts.join('_')}.${extension}`;
}

export function escapeCsvCell(raw: string | number | undefined | null): string {
  const value = raw === undefined || raw === null ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function hexToRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return [
      parseInt(cleaned.slice(0, 2), 16),
      parseInt(cleaned.slice(2, 4), 16),
      parseInt(cleaned.slice(4, 6), 16),
    ];
  }
  return [241, 245, 249];
}

function formatBlockLabelForCsv(block: TimetableBlock, isContinuation = false): string {
  const prefix = block.isPendingApproval
    ? `[PENDING · ${block.requestingDeptCode ?? 'EXT'}] `
    : '';
  if (isContinuation) {
    return `${prefix}(cont.) ${block.subjectCode} · ${block.sectionName}`;
  }
  return `${prefix}${block.subjectCode} - ${block.subjectTitle} (${block.sectionName}) [${block.compactTime}]`;
}

export function buildScheduleCsvContent(ctx: ScheduleExportContext): string {
  const exportedAt = ctx.exportedAt ?? new Date();
  const timestamp = exportedAt.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const rows: string[][] = [];

  // 1. Metadata section
  rows.push(['SCIT Academic SYS — Weekly Class Schedule Matrix Export']);
  rows.push(['Section', ctx.title]);
  rows.push(['View Scope', ctx.bannerSubtitle]);
  rows.push(['Academic Term', `${ctx.semester} · A.Y ${ctx.academicYear}`]);
  rows.push([
    'Summary',
    `${ctx.scheduledCount} scheduled class(es), ${ctx.pendingCount} pending approval(s)`,
  ]);
  rows.push(['Exported At', timestamp]);
  rows.push([]);

  // 2. Weekly Class Schedule Matrix
  rows.push(['WEEKLY CLASS SCHEDULE MATRIX']);
  const matrixHeader: string[] = ['TIME'];
  for (const day of ctx.grid.days) {
    const laneCount = ctx.grid.dayLaneCounts[day];
    for (let laneIdx = 0; laneIdx < laneCount; laneIdx++) {
      matrixHeader.push(
        laneCount > 1 ? `${day.toUpperCase()} (Lane ${laneIdx + 1})` : day.toUpperCase()
      );
      matrixHeader.push(ctx.secondaryColumnLabel);
    }
  }
  rows.push(matrixHeader);

  // Track active spanning blocks per (day, lane) so continuation rows clearly reflect occupied hours
  const activeSpanByLane = new Map<string, { block: TimetableBlock; remaining: number }>();

  ctx.grid.rows.forEach((timeRow, rowIndex) => {
    const line: string[] = [timeRow.label];
    for (const day of ctx.grid.days) {
      const laneCount = ctx.grid.dayLaneCounts[day];
      for (let laneIdx = 0; laneIdx < laneCount; laneIdx++) {
        const laneKey = `${day}::${laneIdx}`;
        const cellKey = `${laneKey}::${rowIndex}`;
        const startingBlock = ctx.grid.startsAt[cellKey];
        if (startingBlock) {
          line.push(formatBlockLabelForCsv(startingBlock, false));
          const secondaryVal =
            ctx.secondaryColumnLabel === 'INSTRUCTOR' || ctx.secondaryColumnLabel === 'TEACHER'
              ? startingBlock.teacherName
              : startingBlock.roomName;
          line.push(
            startingBlock.isPendingApproval
              ? `${secondaryVal} (Pending · ${startingBlock.requestingDeptCode ?? 'Ext'})`
              : secondaryVal
          );
          if (startingBlock.rowSpan > 1) {
            activeSpanByLane.set(laneKey, {
              block: startingBlock,
              remaining: startingBlock.rowSpan - 1,
            });
          } else {
            activeSpanByLane.delete(laneKey);
          }
          continue;
        }

        const activeSpan = activeSpanByLane.get(laneKey);
        if (activeSpan && activeSpan.remaining > 0 && ctx.grid.spannedAt[cellKey]) {
          line.push(formatBlockLabelForCsv(activeSpan.block, true));
          const secondaryVal =
            ctx.secondaryColumnLabel === 'INSTRUCTOR' || ctx.secondaryColumnLabel === 'TEACHER'
              ? activeSpan.block.teacherName
              : activeSpan.block.roomName;
          line.push(secondaryVal);
          if (activeSpan.remaining - 1 <= 0) {
            activeSpanByLane.delete(laneKey);
          } else {
            activeSpanByLane.set(laneKey, {
              block: activeSpan.block,
              remaining: activeSpan.remaining - 1,
            });
          }
          continue;
        }

        activeSpanByLane.delete(laneKey);
        line.push('');
        line.push('');
      }
    }
    rows.push(line);
  });

  rows.push([]);

  // 3. Detailed Schedule Entries Directory
  rows.push(['SCHEDULE ENTRIES DIRECTORY']);
  rows.push([
    'Status',
    'Subject Code',
    'Subject Title',
    'Section',
    'Schedule Slot',
    'Room',
    'Instructor',
  ]);

  const sortedEntries = [...ctx.entries].sort((a, b) => {
    const aPend = a.isPendingApproval ? 1 : 0;
    const bPend = b.isPendingApproval ? 1 : 0;
    if (aPend !== bPend) return aPend - bPend;
    return `${a.subjectCode} ${a.sectionName}`.localeCompare(
      `${b.subjectCode} ${b.sectionName}`
    );
  });

  for (const entry of sortedEntries) {
    rows.push([
      entry.isPendingApproval
        ? `Pending Approval (${entry.requestingDeptCode ?? 'External'})`
        : 'Scheduled',
      entry.subjectCode,
      entry.subjectTitle,
      entry.sectionName,
      entry.scheduleSlot,
      entry.roomName,
      entry.teacherName,
    ]);
  }

  return '\uFEFF' + rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export function exportScheduleToCsv(ctx: ScheduleExportContext): string {
  const filename = buildScheduleExportFilename(ctx, 'csv');
  const csvContent = buildScheduleCsvContent(ctx);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

function fitLinesInBox(
  doc: jsPDF,
  texts: string[],
  maxWidth: number,
  maxLines: number
): string[] {
  const out: string[] = [];
  for (const text of texts) {
    if (!text) continue;
    const wrapped = doc.splitTextToSize(text, Math.max(8, maxWidth)) as string[];
    for (const line of wrapped) {
      if (out.length < maxLines) {
        out.push(line);
      }
    }
    if (out.length >= maxLines) break;
  }
  return out;
}

export function buildSchedulePdfDocument(ctx: ScheduleExportContext): jsPDF {
  const exportedAt = ctx.exportedAt ?? new Date();
  const timestamp = exportedAt.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 297
  const pageH = doc.internal.pageSize.getHeight(); // 210
  const marginX = 10;
  const usableW = pageW - marginX * 2; // 277

  // --- PAGE 1 HEADER ---
  doc.setFillColor(15, 23, 42); // slate-900 bar accent
  doc.rect(marginX, 9, usableW, 0.8, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `${ctx.semester} Schedule A.Y ${ctx.academicYear} — ${ctx.bannerSubtitle}`,
    marginX,
    15.5
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const summaryParts = [
    ctx.title,
    `${ctx.scheduledCount} scheduled ${ctx.scheduledCount === 1 ? 'class' : 'classes'}`,
    ...(ctx.pendingCount > 0 ? [`${ctx.pendingCount} pending approval`] : []),
  ];
  doc.text(summaryParts.join('  ·  '), marginX, 20.5);

  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Exported: ${timestamp}`, pageW - marginX, 15.5, { align: 'right' });

  // --- MATRIX GEOMETRY ---
  const tableTopY = 23.5;
  const headerH = 7.5;
  const rowCount = ctx.grid.rows.length; // 28 rows (7:00 AM - 9:00 PM)
  const footerReserved = 10;
  const gridBodyH = pageH - tableTopY - headerH - footerReserved;
  const rowH = gridBodyH / rowCount; // ~5.95mm

  const timeColW = 24;
  const remainingW = usableW - timeColW;
  const totalLanes = ctx.grid.days.reduce(
    (sum, d) => sum + ctx.grid.dayLaneCounts[d],
    0
  );
  const pairW = remainingW / Math.max(1, totalLanes);
  const subjectW = pairW * 0.63;
  const secondaryW = pairW * 0.37;

  // Draw table header row
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.28);
  doc.rect(marginX, tableTopY, timeColW, headerH, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(15, 23, 42);
  doc.text('TIME', marginX + timeColW / 2, tableTopY + headerH / 2 + 1, {
    align: 'center',
  });

  const laneXOffsets = new Map<string, number>();
  let cursorX = marginX + timeColW;
  for (const day of ctx.grid.days) {
    const lanes = ctx.grid.dayLaneCounts[day];
    for (let laneIdx = 0; laneIdx < lanes; laneIdx++) {
      laneXOffsets.set(`${day}::${laneIdx}`, cursorX);

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(30, 41, 59);
      doc.rect(cursorX, tableTopY, subjectW, headerH, 'FD');
      doc.rect(cursorX + subjectW, tableTopY, secondaryW, headerH, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(totalLanes > 7 ? 6 : 6.8);
      doc.setTextColor(15, 23, 42);
      doc.text(day.toUpperCase(), cursorX + subjectW / 2, tableTopY + headerH / 2 + 1, {
        align: 'center',
      });
      doc.text(
        ctx.secondaryColumnLabel,
        cursorX + subjectW + secondaryW / 2,
        tableTopY + headerH / 2 + 1,
        { align: 'center' }
      );

      cursorX += pairW;
    }
  }

  // Draw base empty grid rows + TIME labels
  const bodyTopY = tableTopY + headerH;
  ctx.grid.rows.forEach((timeRow, rowIdx) => {
    const y = bodyTopY + rowIdx * rowH;

    // TIME cell
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(51, 65, 85);
    doc.setLineWidth(0.2);
    doc.rect(marginX, y, timeColW, rowH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.7);
    doc.setTextColor(15, 23, 42);
    doc.text(timeRow.label, marginX + timeColW / 2, y + rowH / 2 + 0.8, {
      align: 'center',
    });

    // Empty grid cells behind blocks
    let x = marginX + timeColW;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.15);
    for (const day of ctx.grid.days) {
      const lanes = ctx.grid.dayLaneCounts[day];
      for (let laneIdx = 0; laneIdx < lanes; laneIdx++) {
        doc.rect(x, y, subjectW, rowH, 'D');
        doc.rect(x + subjectW, y, secondaryW, rowH, 'D');
        x += pairW;
      }
    }
  });

  // Overlay merged schedule blocks (preserving exact rowSpan)
  for (const day of ALL_SCHEDULE_DAYS) {
    const lanes = ctx.grid.dayLaneCounts[day];
    for (let laneIdx = 0; laneIdx < lanes; laneIdx++) {
      const x = laneXOffsets.get(`${day}::${laneIdx}`);
      if (x === undefined) continue;

      for (let rowIdx = 0; rowIdx < rowCount; rowIdx++) {
        const block = ctx.grid.startsAt[`${day}::${laneIdx}::${rowIdx}`];
        if (!block) continue;

        const blockY = bodyTopY + rowIdx * rowH;
        const blockH = block.rowSpan * rowH;
        const isPending = Boolean(block.isPendingApproval);

        const [bgR, bgG, bgB] = isPending ? [255, 251, 235] : hexToRgb(block.color.bgHex);
        const [txR, txG, txB] = isPending
          ? [120, 53, 15]
          : hexToRgb(block.color.textHex ?? '#0F172A');

        doc.setFillColor(bgR, bgG, bgB);
        if (isPending) {
          doc.setDrawColor(217, 119, 6);
          doc.setLineWidth(0.4);
          doc.setLineDashPattern([1.2, 0.8], 0);
        } else {
          doc.setDrawColor(30, 41, 59);
          doc.setLineWidth(0.25);
          doc.setLineDashPattern([], 0);
        }

        doc.rect(x, blockY, subjectW, blockH, 'FD');
        doc.rect(x + subjectW, blockY, secondaryW, blockH, 'FD');
        doc.setLineDashPattern([], 0);

        // Text inside subject block
        const fontSize = totalLanes > 8 ? 5.2 : 6;
        const lineHeight = fontSize * 0.42;
        const maxLines = Math.max(1, Math.floor((blockH - 1.4) / lineHeight));
        doc.setFontSize(fontSize);
        doc.setTextColor(txR, txG, txB);
        doc.setFont('helvetica', 'bold');

        const labelLines = fitLinesInBox(
          doc,
          [
            ...(isPending ? [`[PENDING · ${block.requestingDeptCode ?? 'EXT'}]`] : []),
            block.subjectTitle,
            block.sectionName,
            block.compactTime,
          ],
          subjectW - 2,
          maxLines
        );

        const totalTextH = labelLines.length * lineHeight;
        let textY = blockY + Math.max(lineHeight + 0.6, (blockH - totalTextH) / 2 + lineHeight * 0.8);
        labelLines.forEach((lineText, idx) => {
          doc.setFont('helvetica', idx <= 1 ? 'bold' : 'normal');
          doc.text(lineText, x + subjectW / 2, textY, { align: 'center' });
          textY += lineHeight;
        });

        // Text inside ROOM / INSTRUCTOR block
        const secondaryText =
          ctx.secondaryColumnLabel === 'INSTRUCTOR' || ctx.secondaryColumnLabel === 'TEACHER'
            ? block.teacherName
            : block.roomName;
        const secLines = fitLinesInBox(
          doc,
          [
            secondaryText,
            ...(isPending ? [`Pending (${block.requestingDeptCode ?? 'Ext'})`] : []),
          ],
          secondaryW - 1.6,
          maxLines
        );
        const totalSecH = secLines.length * lineHeight;
        let secY = blockY + Math.max(lineHeight + 0.6, (blockH - totalSecH) / 2 + lineHeight * 0.8);
        doc.setFont('helvetica', 'bold');
        secLines.forEach((lineText) => {
          doc.text(lineText, x + subjectW + secondaryW / 2, secY, { align: 'center' });
          secY += lineHeight;
        });
      }
    }
  }

  // Page 1 footer
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('SCIT Academic SYS · Official Class Schedule Matrix', marginX, pageH - 4.5);
  doc.text('Page 1', pageW - marginX, pageH - 4.5, { align: 'right' });

  // --- PAGE 2+: SCHEDULE DIRECTORY SUMMARY (if entries exist) ---
  if (ctx.entries.length > 0) {
    doc.addPage();
    let pageNum = 2;

    const drawDirectoryHeader = () => {
      doc.setFillColor(15, 23, 42);
      doc.rect(marginX, 9, usableW, 0.8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(15, 23, 42);
      doc.text(
        `Schedule Directory — ${ctx.bannerSubtitle} (${ctx.semester} A.Y ${ctx.academicYear})`,
        marginX,
        15
      );
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text(`Exported: ${timestamp}`, pageW - marginX, 15, { align: 'right' });
    };

    const colSpecs = [
      { label: 'STATUS', width: 32 },
      { label: 'CODE', width: 22 },
      { label: 'SUBJECT TITLE', width: 67 },
      { label: 'SECTION', width: 28 },
      { label: 'SCHEDULE', width: 52 },
      { label: 'ROOM', width: 34 },
      { label: 'INSTRUCTOR', width: 42 },
    ]; // sums to 277mm

    const drawTableColumnHeaders = (y: number) => {
      let cx = marginX;
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(30, 41, 59);
      doc.setLineWidth(0.25);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      for (const col of colSpecs) {
        doc.rect(cx, y, col.width, 7.5, 'FD');
        doc.text(col.label, cx + 2, y + 5);
        cx += col.width;
      }
      return y + 7.5;
    };

    drawDirectoryHeader();
    let curY = drawTableColumnHeaders(20);

    const sortedEntries = [...ctx.entries].sort((a, b) => {
      const aPend = a.isPendingApproval ? 1 : 0;
      const bPend = b.isPendingApproval ? 1 : 0;
      if (aPend !== bPend) return aPend - bPend;
      return `${a.subjectCode} ${a.sectionName}`.localeCompare(
        `${b.subjectCode} ${b.sectionName}`
      );
    });

    sortedEntries.forEach((entry, idx) => {
      const statusText = entry.isPendingApproval
        ? `Pending (${entry.requestingDeptCode ?? 'Ext'})`
        : 'Scheduled';
      const cellValues = [
        statusText,
        entry.subjectCode,
        entry.subjectTitle,
        entry.sectionName,
        entry.scheduleSlot,
        entry.roomName,
        entry.teacherName,
      ];

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      const wrappedCols = cellValues.map((val, cIdx) =>
        doc.splitTextToSize(val || '', colSpecs[cIdx].width - 4) as string[]
      );
      const maxLineCount = Math.max(1, ...wrappedCols.map((w) => w.length));
      const entryH = Math.max(7, maxLineCount * 3.8 + 3);

      if (curY + entryH > pageH - 12) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text('SCIT Academic SYS · Official Class Schedule Matrix', marginX, pageH - 4.5);
        doc.text(`Page ${pageNum}`, pageW - marginX, pageH - 4.5, { align: 'right' });

        doc.addPage();
        pageNum += 1;
        drawDirectoryHeader();
        curY = drawTableColumnHeaders(20);
      }

      let cx = marginX;
      colSpecs.forEach((col, cIdx) => {
        if (entry.isPendingApproval) {
          doc.setFillColor(255, 251, 235);
        } else if (idx % 2 === 1) {
          doc.setFillColor(248, 250, 252);
        } else {
          doc.setFillColor(255, 255, 255);
        }
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.2);
        doc.rect(cx, curY, col.width, entryH, 'FD');

        doc.setTextColor(entry.isPendingApproval ? 146 : 15, entry.isPendingApproval ? 64 : 23, entry.isPendingApproval ? 14 : 42);
        doc.setFont('helvetica', cIdx <= 1 ? 'bold' : 'normal');
        doc.setFontSize(7.5);
        let ly = curY + 4.5;
        for (const textLine of wrappedCols[cIdx]) {
          doc.text(textLine, cx + 2, ly);
          ly += 3.8;
        }
        cx += col.width;
      });

      curY += entryH;
    });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('SCIT Academic SYS · Official Class Schedule Matrix', marginX, pageH - 4.5);
    doc.text(`Page ${pageNum}`, pageW - marginX, pageH - 4.5, { align: 'right' });
  }

  return doc;
}

export function exportScheduleToPdf(ctx: ScheduleExportContext): string {
  const filename = buildScheduleExportFilename(ctx, 'pdf');
  const doc = buildSchedulePdfDocument(ctx);
  doc.save(filename);
  return filename;
}

export { formatScheduleSlot };
