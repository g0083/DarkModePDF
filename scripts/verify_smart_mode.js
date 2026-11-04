const { PDFDocument, rgb, PDFName } = require('pdf-lib');
const fs = require('fs');
const path = require('path');
const pako = require('pako');

// --- MOCKED LOGIC FROM pdfUtils.ts ---
// Detailed reproduction of invertPdfSmart logic (NOW WITH DECOMPRESSION)
const invertPdfSmartLogic = async (inputBuffer) => {
    const pdfDoc = await PDFDocument.load(inputBuffer);
    const pages = pdfDoc.getPages();

    // Helper to format float to string
    const f = (n) => Math.max(0, Math.min(1, n)).toFixed(3);
    const invert = (n) => f(1.0 - n);

    for (const page of pages) {
        const { width, height } = page.getSize();

        // 1. Get all Content Streams
        const contentStreams = page.node.Contents();
        let streams = [];

        if (!contentStreams) {
            continue;
        } else if (contentStreams.constructor.name === 'PDFStream') {
            streams = [contentStreams];
        } else if (contentStreams.constructor.name === 'PDFArray') {
            streams = contentStreams.asArray();
        }

        console.log(`[Verify] Processing page: ${width}x${height}. Streams: ${streams.length}`);

        // 2. Prepare Black Background Command (Encapsulated)
        const blackBgCmd = `
            q
            0 0 0 rg 
            0 0 0 RG 
            0 0 ${width} ${height} re 
            f 
            Q
            1 1 1 rg 
            1 1 1 RG 
        `;

        // 3. Concatenate and Modify Streams
        let fullStreamText = '';
        for (const streamRef of streams) {
            const stream = pdfDoc.context.lookup(streamRef);
            if (stream) {
                let bytes = stream.getContents();

                const filter = stream.dict.get(PDFName.of('Filter'));

                // Debug Dict Keys
                console.log("Stream Dict Keys:", stream.dict.keys().map(k => k.toString()).join(', '));
                if (filter) console.log("Filter Value:", filter.toString());

                let isFlate = false;
                if (filter && filter.toString() === '/FlateDecode') {
                    isFlate = true;
                } else if (Array.isArray(filter) && filter.find(f => f.toString() === '/FlateDecode')) {
                    isFlate = true;
                }

                // Fallback Sniffing (0x78 = 'x')
                if (!isFlate && bytes[0] === 0x78) {
                    console.log("Sniffed zlib header (0x78), attempting inflate...");
                    isFlate = true;
                }

                // Fallback: If bytes start with 0x78 0x9C (zlib default) etc, it's likely compressed.
                // But relying on Filter is better.
                // However, pdf-lib's getContents() returns the RAW contents (compressed).

                // Debug
                // console.log("Stream Filter:", filter?.toString());

                // If compressed, decompress
                if (isFlate) {
                    try {
                        const decompressed = pako.inflate(bytes);
                        // console.log("Decompressed success. Length:", decompressed.length);
                        fullStreamText += '\n' + String.fromCharCode(...decompressed);
                    } catch (e) {
                        console.warn("Decompression failed, using raw:", e.message);
                        fullStreamText += '\n' + String.fromCharCode(...bytes);
                    }
                } else {
                    fullStreamText += '\n' + String.fromCharCode(...bytes);
                }
            }
        }

        console.log(`[Verify] Stream Text (Head): ${fullStreamText.substring(0, 300).replace(/\n/g, ' ')}`);

        let modifiedText = fullStreamText;

        // Regex Replacements

        // 1. RGB (rg/RG)
        modifiedText = modifiedText.replace(/(\d*\.?\d+)\s+(\d*\.?\d+)\s+(\d*\.?\d+)\s+(rg|RG)/gi, (match, r, g, b, op) => {
            console.log(`  > Inverting RGB: ${r} ${g} ${b} ${op}`);
            return `${invert(parseFloat(r))} ${invert(parseFloat(g))} ${invert(parseFloat(b))} ${op}`;
        });

        // 2. Grayscale (g/G)
        // Note: added \b to prevent matching coordinate parts
        modifiedText = modifiedText.replace(/(\b\d*\.?\d+)\s+(g|G)/g, (match, v, op) => {
            console.log(`  > Inverting Grayscale: ${v} ${op}`);
            return `${invert(parseFloat(v))} ${op}`;
        });

        // 3. CMYK (k/K)
        modifiedText = modifiedText.replace(/(\d*\.?\d+)\s+(\d*\.?\d+)\s+(\d*\.?\d+)\s+(\d*\.?\d+)\s+(k|K)/gi, (match, c, m, y, k, op) => {
            console.log(`  > Inverting CMYK: ${c} ${m} ${y} ${invert(parseFloat(k))} ${op}`);
            return `${c} ${m} ${y} ${invert(parseFloat(k))} ${op}`;
        });

        // Prepend Background & Default White setup
        modifiedText = blackBgCmd + '\n' + modifiedText;

        // Replace Content using pdf-lib flateStream (auto-compresses)
        const newStreamRef = pdfDoc.context.register(pdfDoc.context.flateStream(modifiedText));
        page.node.set(pdfDoc.context.obj('Contents'), newStreamRef);

        // --- NEW: XObject Processing (Deep Invert) ---
        const resources = page.node.Resources();
        if (resources) {
            const xObjects = resources.get(PDFName.of('XObject'));
            if (xObjects && (xObjects.constructor.name === 'PDFDict' || xObjects.keys)) { // keys check for generic
                const xObjectsDict = xObjects;

                for (const key of xObjectsDict.keys()) {
                    const xObjectRef = xObjectsDict.get(key);
                    const xObject = pdfDoc.context.lookup(xObjectRef);

                    if (xObject && xObject.dict) {
                        const subtype = xObject.dict.get(PDFName.of('Subtype'));
                        if (subtype && subtype.toString() === '/Form') {
                            console.log("  > Found Form XObject:", key.toString());

                            // Decompress & Process XObject Stream
                            let xBytes = xObject.getContents();
                            let xText = '';

                            const xFilter = xObject.dict.get(PDFName.of('Filter'));
                            let xIsFlate = false;
                            if (xFilter && xFilter.toString() === '/FlateDecode') xIsFlate = true;
                            if (!xIsFlate && xBytes[0] === 0x78) xIsFlate = true;

                            if (xIsFlate) {
                                try {
                                    xText = String.fromCharCode(...pako.inflate(xBytes));
                                } catch (e) { xText = String.fromCharCode(...xBytes); }
                            } else {
                                xText = String.fromCharCode(...xBytes);
                            }

                            // Invert
                            let xMod = xText;
                            xMod = xMod.replace(/(\d*\.?\d+)\s+(\d*\.?\d+)\s+(\d*\.?\d+)\s+(rg|RG)/gi, (m, r, g, b, op) => `${invert(parseFloat(r))} ${invert(parseFloat(g))} ${invert(parseFloat(b))} ${op}`);

                            // Create Replacement Stream
                            const newXDict = xObject.dict.clone();
                            newXDict.delete(PDFName.of('Length'));
                            newXDict.delete(PDFName.of('Filter'));

                            const newXStream = pdfDoc.context.flateStream(xMod, newXDict);
                            const newXRef = pdfDoc.context.register(newXStream);

                            // Update Resource
                            xObjectsDict.set(key, newXRef);
                            console.log("  > Inverted XObject Stream.");
                        }
                    }
                }
            }
        }
    }

    return await pdfDoc.save();
};

// Update runTest to use the logic
async function runTest() {
    console.log("Generating complex PDF with Form XObject...");
    const doc = await PDFDocument.create();
    const page = doc.addPage([500, 500]);

    // Create a Form XObject
    const xObject = doc.context.flateStream(
        '0 0 0 rg /Helvetica 30 Tf (Hello inside XObject!) Tj'
    );
    const xObjectRef = doc.context.register(xObject);

    // Add XObject to resources
    const xObjectKey = PDFName.of('F1');
    const xObjectsDict = doc.context.obj({});
    xObjectsDict.set(xObjectKey, xObjectRef);

    // Set XObject properties (Form)
    xObject.dict.set(PDFName.of('Type'), PDFName.of('XObject'));
    xObject.dict.set(PDFName.of('Subtype'), PDFName.of('Form'));
    xObject.dict.set(PDFName.of('BBox'), doc.context.obj([0, 0, 500, 500])); // BBox is mandatory

    // Embed Font
    const font = await doc.embedStandardFont('Helvetica');
    const fontRef = doc.context.register(font.ref); // This is ref? No.
    // pdf-lib fonts are higher level.
    // Accessing raw font ref:
    const helveticaFont = await doc.embedStandardFont('Helvetica')
    const helveticaRef = helveticaFont.ref

    const fontsDict = doc.context.obj({ Helvetica: helveticaRef });
    xObject.dict.set(PDFName.of('Resources'), doc.context.obj({ Font: fontsDict }));

    // Add generic resources to page
    page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: xObjectsDict }));

    // Draw XObject on Page
    page.node.set(PDFName.of('Contents'), doc.context.register(
        doc.context.flateStream('q 1 0 0 1 50 400 cm /F1 Do Q')
    ));

    const pdfBytes = await doc.save();
    fs.writeFileSync('test_complex_original.pdf', pdfBytes);

    console.log("Running Deep Invert Logic...");
    const invertedBytes = await invertPdfSmartLogic(pdfBytes);
    fs.writeFileSync('test_complex_inverted.pdf', invertedBytes);

    // Verify
    console.log("\n--- VERIFICATION ---");
    const outDoc = await PDFDocument.load(invertedBytes);
    const outPage = outDoc.getPages()[0];
    const outResources = outPage.node.Resources();
    const outXObjects = outResources.get(PDFName.of('XObject'));
    const outF1Ref = outXObjects.get(PDFName.of('F1'));
    const outF1 = outDoc.context.lookup(outF1Ref);

    const outBytes = pako.inflate(outF1.getContents());
    const outText = String.fromCharCode(...outBytes);

    console.log("XObject Content:", outText);

    if (outText.includes("1.000 1.000 1.000 rg")) {
        console.log("PASS: XObject text color inverted to White!");
    } else {
        console.log("FAIL: XObject text color NOT inverted.");
    }
}

runTest().catch(e => console.error("Test Crashed:", e));
