export async function renderPlanPage(file, pageNumber) {
  if (file.size > 8 * 1024 * 1024) throw new Error('Upload a PDF up to 8 MB.');
  const { GlobalWorkerOptions, getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
  try {
    const document = await task.promise;
    if (pageNumber < 1 || pageNumber > document.numPages) throw new Error('Choose a page in this PDF.');
    const page = await document.getPage(pageNumber);
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 1600 / Math.max(natural.height, natural.width)) });
    const canvas = window.document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    await page.render({ canvas, viewport }).promise;
    return { image: canvas.toDataURL('image/jpeg', 0.9), pageCount: document.numPages };
  } catch {
    throw new Error('This PDF page could not be rendered. Try an unprotected PDF or upload an image.');
  } finally {
    await task.destroy();
  }
}
