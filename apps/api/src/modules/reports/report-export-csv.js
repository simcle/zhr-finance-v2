import { EXPORT_MAX_BYTES, ReportExportError } from './report-export-budget.js';
export const CSV_SCHEMA_VERSION = '1';
const invalid = () => { throw new ReportExportError('EXPORT_DATA_INVALID',500); };
export function csvCell(value, type, nullable = false) {
    if (value === null) { if(nullable)return '""'; invalid(); }
    if (type === 'integer') {
        if (!Number.isSafeInteger(value)) invalid();
        return `"${Object.is(value,-0) ? '0' : String(value)}"`;
    }
    if (type !== 'text' || typeof value !== 'string' || !value.isWellFormed() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\uFEFF]/u.test(value)) invalid();
    // Excel-oriented protection only for typed text, including prefixes after whitespace.
    // Retain the original content; the added tab is part of the exported text value.
    const protectedValue = /^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(value) ? '\t'+value : value;
    return '"'+protectedValue.replaceAll('"','""')+'"';
}
// No financial aggregation: all records and typed values are supplied by the report adapter.
export function encodeReportCsv({columns,metadata,summary,details}, context) {
    const chunks = []; let bytes = 3;
    const append = cells => {
        context.check();
        const line = cells.join(',')+'\r\n'; bytes += Buffer.byteLength(line,'utf8');
        if (bytes > EXPORT_MAX_BYTES) throw new ReportExportError('EXPORT_TOO_LARGE');
        chunks.push(Buffer.from(line,'utf8'));
    };
    append(['record_type','key','value',...columns.map(column=>column.key)].map(value=>csvCell(value,'text')));
    for (const [recordType,records] of [['METADATA',metadata],['SUMMARY',summary]]) {
        for (const record of records) append([csvCell(recordType,'text'),csvCell(record.key,'text'),csvCell(record.value,record.type,record.nullable===true),...columns.map(()=>csvCell(null,'text',true))]);
    }
    for (const row of details) append([csvCell('DETAIL','text'),csvCell(null,'text',true),csvCell(null,'text',true),...columns.map(column=>csvCell(row[column.key],column.type,column.nullable===true))]);
    context.check();
    return Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),...chunks],bytes);
}
