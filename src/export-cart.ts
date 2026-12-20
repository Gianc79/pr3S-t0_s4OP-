import { strToU8, zipSync } from 'fflate';

export type ExportFormat = 'xlsx' | 'json' | 'csv';

export interface ExportCartItemInput {
    id: number;
    price: number;
    quantity: number;
    description?: string;
}

export interface ExportRow {
    'Nome Spesa': string;
    Data: string;
    Articolo: string;
    Pezzi: number;
    'Prezzo Unitario': number;
    Importo: number;
}

export interface ExportPayload {
    fileName: string;
    mimeType: string;
    extension: `.${ExportFormat}`;
    description: string;
    bytes: Uint8Array;
}

const DEFAULT_EXPENSE_NAME = 'Spesa';

function round2(value: number): number {
    return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function sanitizeExpenseName(raw: string): string {
    const cleaned = raw
        .trim()
        .replace(/[\\/:*?"<>|]/g, '')
        .replace(/\s+/g, '_')
        .slice(0, 10);
    return cleaned || DEFAULT_EXPENSE_NAME;
}

export function formatDateToGgmmaa(isoDate: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
    if (match) {
        const [, year, month, day] = match;
        return `${day}${month}${year.slice(-2)}`;
    }
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yy = String(now.getFullYear()).slice(-2);
    return `${dd}${mm}${yy}`;
}

export function formatDateToDisplay(isoDate: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
    if (match) {
        const [, year, month, day] = match;
        return `${day}/${month}/${year}`;
    }
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = String(now.getFullYear());
    return `${dd}/${mm}/${yyyy}`;
}

export function getTodayIsoDate(): string {
    const now = new Date();
    const yyyy = String(now.getFullYear());
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

export function buildBaseExportName(rawExpenseName: string, isoDate: string): string {
    const safeName = sanitizeExpenseName(rawExpenseName);
    const ggmmaa = formatDateToGgmmaa(isoDate);
    return `${safeName}_${ggmmaa}`;
}

function buildExcelTableName(rawExpenseName: string, isoDate: string): string {
    const ggmmaa = formatDateToGgmmaa(isoDate);
    let safePrefix = rawExpenseName
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, '_')
        .replace(/[^A-Za-z0-9_]/g, '')
        .slice(0, 10);

    if (!safePrefix) {
        safePrefix = DEFAULT_EXPENSE_NAME;
    }
    if (/^[0-9]/.test(safePrefix)) {
        safePrefix = `_${safePrefix}`;
    }
    return `${safePrefix}_${ggmmaa}`;
}

export function formatDateToShortDisplay(isoDate: string): string {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
    if (match) {
        const [, year, month, day] = match;
        return `${day}/${month}/${year.slice(-2)}`;
    }
    const now = new Date();
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yy = String(now.getFullYear()).slice(-2);
    return `${dd}/${mm}/${yy}`;
}

function isoDateToExcelSerial(isoDate: string): number {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
    const now = new Date();
    const year = match ? Number(match[1]) : now.getFullYear();
    const month = match ? Number(match[2]) : now.getMonth() + 1;
    const day = match ? Number(match[3]) : now.getDate();
    // Epoca Excel (sistema 1900 con bug bisestile 1900): 1899-12-30 UTC
    const utcMs = Date.UTC(year, month - 1, day);
    const excelEpochMs = Date.UTC(1899, 11, 30);
    return Math.round((utcMs - excelEpochMs) / 86400000);
}

function normalizeDisplayExpenseName(raw: string): string {
    const trimmed = raw.trim().slice(0, 10);
    return trimmed || DEFAULT_EXPENSE_NAME;
}

/**
 * Ordina gli articoli dal meno recente (in alto) al più recente (in basso).
 * Nel carrello l'indice 0 è il più recente (unshift), quindi invertiamo l'array.
 */
export function buildExportRows(
    cart: ExportCartItemInput[],
    rawExpenseName: string,
    isoDate: string
): ExportRow[] {
    const expenseLabel = normalizeDisplayExpenseName(rawExpenseName);
    const shortDate = formatDateToShortDisplay(isoDate);
    const chronological = [...cart].reverse();

    return chronological.map((item, idx) => {
        const desc = item.description && item.description.trim()
            ? item.description.trim()
            : `Art. ${idx + 1}`;
        const qty = Math.max(1, Math.round(Number(item.quantity) || 1));
        const unitPrice = round2(Number(item.price) || 0);
        const amount = round2(qty * unitPrice);

        return {
            'Nome Spesa': expenseLabel,
            Data: shortDate,
            Articolo: desc,
            Pezzi: qty,
            'Prezzo Unitario': unitPrice,
            Importo: amount,
        };
    });
}

function escapeXml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

class SharedStringTable {
    private readonly indexByText = new Map<string, number>();
    private readonly list: string[] = [];
    private totalRefs = 0;

    add(text: string): number {
        this.totalRefs += 1;
        const existing = this.indexByText.get(text);
        if (existing !== undefined) {
            return existing;
        }
        const idx = this.list.length;
        this.indexByText.set(text, idx);
        this.list.push(text);
        return idx;
    }

    toXml(): string {
        const itemsXml = this.list
            .map(text => {
                const preserve = /^\s|\s$|\s{2,}/.test(text) ? ' xml:space="preserve"' : '';
                return `<si><t${preserve}>${escapeXml(text)}</t></si>`;
            })
            .join('');
        return (
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
            `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.totalRefs}" uniqueCount="${this.list.length}">` +
            itemsXml +
            `</sst>`
        );
    }
}

function buildOfficeThemeXml(): string {
    return (
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme">` +
        `<a:themeElements>` +
        `<a:clrScheme name="Office">` +
        `<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>` +
        `<a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>` +
        `<a:dk2><a:srgbClr val="44546A"/></a:dk2>` +
        `<a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>` +
        `<a:accent1><a:srgbClr val="4472C4"/></a:accent1>` +
        `<a:accent2><a:srgbClr val="ED7D31"/></a:accent2>` +
        `<a:accent3><a:srgbClr val="A5A5A5"/></a:accent3>` +
        `<a:accent4><a:srgbClr val="FFC000"/></a:accent4>` +
        `<a:accent5><a:srgbClr val="5B9BD5"/></a:accent5>` +
        `<a:accent6><a:srgbClr val="70AD47"/></a:accent6>` +
        `<a:hlink><a:srgbClr val="0563C1"/></a:hlink>` +
        `<a:folHlink><a:srgbClr val="954F72"/></a:folHlink>` +
        `</a:clrScheme>` +
        `<a:fontScheme name="Office">` +
        `<a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>` +
        `<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>` +
        `</a:fontScheme>` +
        `<a:fmtScheme name="Office">` +
        `<a:fillStyleLst>` +
        `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
        `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
        `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
        `</a:fillStyleLst>` +
        `<a:lnStyleLst>` +
        `<a:ln w="6350" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>` +
        `<a:ln w="12700" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>` +
        `<a:ln w="19050" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>` +
        `</a:lnStyleLst>` +
        `<a:effectStyleLst>` +
        `<a:effectStyle><a:effectLst/></a:effectStyle>` +
        `<a:effectStyle><a:effectLst/></a:effectStyle>` +
        `<a:effectStyle><a:effectLst/></a:effectStyle>` +
        `</a:effectStyleLst>` +
        `<a:bgFillStyleLst>` +
        `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
        `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
        `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>` +
        `</a:bgFillStyleLst>` +
        `</a:fmtScheme>` +
        `</a:themeElements>` +
        `</a:theme>`
    );
}

function buildXlsxBytes(rows: ExportRow[], tableName: string, isoDate: string): Uint8Array {
    const sheetName = 'Spesa';
    const dataRowCount = rows.length;
    const lastDataRow = 1 + dataRowCount;
    const totalRow = lastDataRow + 1;
    const grandTotal = round2(rows.reduce((sum, row) => sum + row.Importo, 0));
    const excelDateSerial = isoDateToExcelSerial(isoDate);
    const nowIso = new Date().toISOString();

    // Excel richiede Shared Strings (t="s") per le celle testuali e le intestazioni di una Tabella (CT_Table)
    const sst = new SharedStringTable();
    const hNomeSpesa = sst.add('NOME SPESA');
    const hData = sst.add('DATA');
    const hArticolo = sst.add('ARTICOLO');
    const hPezzi = sst.add('PEZZI');
    const hPrezzoUnitario = sst.add('PREZZO UNITARIO');
    const hImporto = sst.add('IMPORTO');

    const headerRowXml =
        `<row r="1" spans="1:6" ht="29" customHeight="1">` +
        `<c r="A1" t="s" s="1"><v>${hNomeSpesa}</v></c>` +
        `<c r="B1" t="s" s="1"><v>${hData}</v></c>` +
        `<c r="C1" t="s" s="1"><v>${hArticolo}</v></c>` +
        `<c r="D1" t="s" s="1"><v>${hPezzi}</v></c>` +
        `<c r="E1" t="s" s="1"><v>${hPrezzoUnitario}</v></c>` +
        `<c r="F1" t="s" s="1"><v>${hImporto}</v></c>` +
        `</row>`;

    // Riferimento strutturato canonico OOXML reso in Excel italiano come:
    // =SE(CONTA.VUOTE(Spesa_GGMMAA[@[PEZZI]:[PREZZO UNITARIO]])>0;0;[@PEZZI]*[@[PREZZO UNITARIO]])
    const calcFormulaXml =
        `IF(COUNTBLANK(${tableName}[[#This Row],[PEZZI]:[PREZZO UNITARIO]])>0,0,` +
        `${tableName}[[#This Row],[PEZZI]]*${tableName}[[#This Row],[PREZZO UNITARIO]])`;

    const dataRowsXml = rows
        .map((row, idx) => {
            const r = idx + 2;
            const nomeSpesaIdx = sst.add(row['Nome Spesa']);
            const artIdx = sst.add(row.Articolo);
            return (
                `<row r="${r}" spans="1:6" ht="14.5" customHeight="1">` +
                `<c r="A${r}" t="s" s="2"><v>${nomeSpesaIdx}</v></c>` +
                `<c r="B${r}" s="7"><v>${excelDateSerial}</v></c>` +
                `<c r="C${r}" t="s" s="2"><v>${artIdx}</v></c>` +
                `<c r="D${r}" s="3"><v>${row.Pezzi}</v></c>` +
                `<c r="E${r}" s="4"><v>${row['Prezzo Unitario']}</v></c>` +
                `<c r="F${r}" s="4"><f>${escapeXml(calcFormulaXml)}</f><v>${row.Importo}</v></c>` +
                `</row>`
            );
        })
        .join('');

    const totalLabelIdx = sst.add('Totale');
    const totalFormulaXml = `SUBTOTAL(109,${tableName}[IMPORTO])`;
    const totalRowXml =
        `<row r="${totalRow}" spans="1:6" ht="14.5" customHeight="1">` +
        `<c r="A${totalRow}" t="s" s="5"><v>${totalLabelIdx}</v></c>` +
        `<c r="B${totalRow}" s="7"/>` +
        `<c r="C${totalRow}" s="2"/>` +
        `<c r="D${totalRow}" s="3"/>` +
        `<c r="E${totalRow}" s="4"/>` +
        `<c r="F${totalRow}" s="6"><f>${escapeXml(totalFormulaXml)}</f><v>${grandTotal}</v></c>` +
        `</row>`;

    const contentTypesXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
        `<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
        `<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
        `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>` +
        `</Types>`;

    const rootRelsXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
        `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>` +
        `</Relationships>`;

    const corePropsXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
        `<dc:creator>PrestoSpesa</dc:creator>` +
        `<cp:lastModifiedBy>PrestoSpesa</cp:lastModifiedBy>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>` +
        `<dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>` +
        `</cp:coreProperties>`;

    const appPropsXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">` +
        `<Application>Microsoft Excel</Application>` +
        `<DocSecurity>0</DocSecurity>` +
        `<ScaleCrop>false</ScaleCrop>` +
        `<HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Fogli di lavoro</vt:lpstr></vt:variant><vt:variant><vt:i4>1</vt:i4></vt:variant></vt:vector></HeadingPairs>` +
        `<TitlesOfParts><vt:vector size="1" baseType="lpstr"><vt:lpstr>${escapeXml(sheetName)}</vt:lpstr></vt:vector></TitlesOfParts>` +
        `<LinksUpToDate>false</LinksUpToDate>` +
        `<SharedDoc>false</SharedDoc>` +
        `<HyperlinksChanged>false</HyperlinksChanged>` +
        `<AppVersion>16.0300</AppVersion>` +
        `</Properties>`;

    // <bookViews> è essenziale affinché Excel abiliti la barra dei fogli e l'aggiunta di nuovi fogli
    const workbookXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<fileVersion appName="xl" lastEdited="7" lowestEdited="7" rupBuild="24729"/>` +
        `<workbookPr defaultThemeVersion="166925"/>` +
        `<bookViews>` +
        `<workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="15000" activeTab="0" showSheetTabs="1"/>` +
        `</bookViews>` +
        `<sheets>` +
        `<sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/>` +
        `</sheets>` +
        `<calcPr calcId="191029" fullCalcOnLoad="1"/>` +
        `</workbook>`;

    const workbookRelsXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>` +
        `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
        `</Relationships>`;

    // Formato Contabilità (€) standard Excel Italia a 2 decimali + Data gg/mm/aa
    const accountingEuroFmt = `_-[$€-410]* #,##0.00_-;-[$€-410]* #,##0.00_-;_-[$€-410]* &quot;-&quot;??_-;_-@_-`;
    const shortDateFmt = `dd/mm/yy`;

    // Nota: fontId 1 ha colore esplicito bianco (FFFFFFFF) per le intestazioni su sfondo blu TableStyleMedium2
    const stylesXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<numFmts count="2">` +
        `<numFmt numFmtId="164" formatCode="${accountingEuroFmt}"/>` +
        `<numFmt numFmtId="165" formatCode="${shortDateFmt}"/>` +
        `</numFmts>` +
        `<fonts count="3">` +
        `<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>` +
        `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>` +
        `<font><b/><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/></font>` +
        `</fonts>` +
        `<fills count="2">` +
        `<fill><patternFill patternType="none"/></fill>` +
        `<fill><patternFill patternType="gray125"/></fill>` +
        `</fills>` +
        `<borders count="1">` +
        `<border><left/><right/><top/><bottom/><diagonal/></border>` +
        `</borders>` +
        `<cellStyleXfs count="1">` +
        `<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>` +
        `</cellStyleXfs>` +
        `<cellXfs count="8">` +
        `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
        `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>` +
        `<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
        `<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
        `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
        `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>` +
        `<xf numFmtId="164" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>` +
        `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>` +
        `</cellXfs>` +
        `<cellStyles count="1">` +
        `<cellStyle name="Normal" xfId="0" builtinId="0"/>` +
        `</cellStyles>` +
        `<dxfs count="4">` +
        `<dxf><numFmt numFmtId="49" formatCode="@"/><alignment horizontal="left" vertical="center"/></dxf>` +
        `<dxf><numFmt numFmtId="165" formatCode="${shortDateFmt}"/><alignment horizontal="center" vertical="center"/></dxf>` +
        `<dxf><numFmt numFmtId="1" formatCode="0"/><alignment horizontal="center" vertical="center"/></dxf>` +
        `<dxf><numFmt numFmtId="164" formatCode="${accountingEuroFmt}"/><alignment vertical="center"/></dxf>` +
        `</dxfs>` +
        `<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>` +
        `</styleSheet>`;

    // Larghezze colonne: Nome Spesa = 12, Data = 12, Articolo = 25, Pezzi / Prezzo Unitario / Importo = 12 (+0.71 padding OOXML)
    const sheetXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<dimension ref="A1:F${totalRow}"/>` +
        `<sheetViews>` +
        `<sheetView tabSelected="1" workbookViewId="0">` +
        `<selection activeCell="A1" sqref="A1"/>` +
        `</sheetView>` +
        `</sheetViews>` +
        `<sheetFormatPr defaultRowHeight="14.5" customHeight="1"/>` +
        `<cols>` +
        `<col min="1" max="1" width="12.71" style="2" customWidth="1"/>` +
        `<col min="2" max="2" width="12.71" style="7" customWidth="1"/>` +
        `<col min="3" max="3" width="25.71" style="2" customWidth="1"/>` +
        `<col min="4" max="4" width="12.71" style="3" customWidth="1"/>` +
        `<col min="5" max="6" width="12.71" style="4" customWidth="1"/>` +
        `</cols>` +
        `<sheetData>` +
        headerRowXml +
        dataRowsXml +
        totalRowXml +
        `</sheetData>` +
        `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>` +
        `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>` +
        `</worksheet>`;

    const sheetRelsXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/>` +
        `</Relationships>`;

    const tableXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="${escapeXml(tableName)}" displayName="${escapeXml(tableName)}" ref="A1:F${totalRow}" totalsRowCount="1">` +
        `<autoFilter ref="A1:F${lastDataRow}"/>` +
        `<tableColumns count="6">` +
        `<tableColumn id="1" name="NOME SPESA" totalsRowLabel="Totale" dataDxfId="0"/>` +
        `<tableColumn id="2" name="DATA" dataDxfId="1"/>` +
        `<tableColumn id="3" name="ARTICOLO" dataDxfId="0"/>` +
        `<tableColumn id="4" name="PEZZI" dataDxfId="2"/>` +
        `<tableColumn id="5" name="PREZZO UNITARIO" dataDxfId="3"/>` +
        `<tableColumn id="6" name="IMPORTO" totalsRowFunction="sum" dataDxfId="3">` +
        `<calculatedColumnFormula>${escapeXml(calcFormulaXml)}</calculatedColumnFormula>` +
        `</tableColumn>` +
        `</tableColumns>` +
        `<tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/>` +
        `</table>`;

    return zipSync(
        {
            '[Content_Types].xml': strToU8(contentTypesXml),
            '_rels/.rels': strToU8(rootRelsXml),
            'docProps/core.xml': strToU8(corePropsXml),
            'docProps/app.xml': strToU8(appPropsXml),
            'xl/workbook.xml': strToU8(workbookXml),
            'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml),
            'xl/theme/theme1.xml': strToU8(buildOfficeThemeXml()),
            'xl/styles.xml': strToU8(stylesXml),
            'xl/sharedStrings.xml': strToU8(sst.toXml()),
            'xl/worksheets/sheet1.xml': strToU8(sheetXml),
            'xl/worksheets/_rels/sheet1.xml.rels': strToU8(sheetRelsXml),
            'xl/tables/table1.xml': strToU8(tableXml),
        },
        { level: 6 }
    );
}

function escapeCsvCell(value: string): string {
    if (/[;"\r\n]/.test(value)) {
        return `"${value.replace(/"/g, '""')}"`;
    }
    return value;
}

function formatItalianDecimal(value: number): string {
    return round2(value).toFixed(2).replace('.', ',');
}

function buildCsvBytes(rows: ExportRow[]): Uint8Array {
    const lines = ['Nome Spesa;Data;Articolo;Pezzi;Prezzo Unitario;Importo'];
    for (const row of rows) {
        lines.push(
            [
                escapeCsvCell(row['Nome Spesa']),
                escapeCsvCell(row.Data),
                escapeCsvCell(row.Articolo),
                String(row.Pezzi),
                formatItalianDecimal(row['Prezzo Unitario']),
                formatItalianDecimal(row.Importo),
            ].join(';')
        );
    }
    // BOM UTF-8 per apertura immediata con accenti corretti in Excel italiano e Power Query
    return strToU8(`\uFEFF${lines.join('\r\n')}`);
}

function buildJsonBytes(rows: ExportRow[]): Uint8Array {
    // Array piatto di oggetti con chiavi identiche alla tabella Excel e tipi numerici nativi per Power Query / BI
    const jsonText = JSON.stringify(rows, null, 2);
    return strToU8(jsonText);
}

export function generateCartExport(
    cart: ExportCartItemInput[],
    format: ExportFormat,
    rawExpenseName: string,
    isoDate: string
): ExportPayload {
    const baseName = buildBaseExportName(rawExpenseName, isoDate);
    const rows = buildExportRows(cart, rawExpenseName, isoDate);

    if (format === 'xlsx') {
        const tableName = buildExcelTableName(rawExpenseName, isoDate);
        return {
            fileName: `${baseName}.xlsx`,
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            extension: '.xlsx',
            description: 'Cartella di lavoro Excel',
            bytes: buildXlsxBytes(rows, tableName, isoDate),
        };
    }

    if (format === 'json') {
        return {
            fileName: `${baseName}.json`,
            mimeType: 'application/json',
            extension: '.json',
            description: 'File JSON',
            bytes: buildJsonBytes(rows),
        };
    }

    return {
        fileName: `${baseName}.csv`,
        mimeType: 'text/csv',
        extension: '.csv',
        description: 'File CSV',
        bytes: buildCsvBytes(rows),
    };
}

export function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const slice = bytes.subarray(i, i + chunkSize);
        binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
}
