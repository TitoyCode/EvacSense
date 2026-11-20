import { apiRequest } from './api';

const chunkSize = 500_000;

export function readFileData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The floor plan could not be read.'));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

export async function uploadPlanAsset(token, dataUrl) {
  const content = dataUrl.slice(dataUrl.indexOf(',') + 1);
  if (!content || content.length > 11_184_812) throw new Error('Use a floor plan up to 8 MB.');
  const assetId = crypto.randomUUID();
  for (let offset = 0; offset < content.length; offset += chunkSize) {
    await apiRequest('/plan-assets', token, {
      method: 'POST', body: JSON.stringify({ assetId, chunk: offset / chunkSize, content: content.slice(offset, offset + chunkSize) }),
    });
  }
  return assetId;
}

export async function readPlanAsset(token, asset) {
  const parts = [];
  for (let chunk = 0; chunk < asset.chunks; chunk++) {
    const result = await apiRequest(`/plan-assets/${encodeURIComponent(asset.assetId)}/${chunk}`, token);
    parts.push(result.content);
  }
  return `data:${asset.contentType};base64,${parts.join('')}`;
}
