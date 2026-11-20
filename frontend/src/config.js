export const CAMPUS_PATH = window.location.pathname.match(/^\/campus\/[a-z0-9-]+(?=\/|$)/)?.[0] || '';
export const HOSTED_BUILD = process.env.REACT_APP_HOSTED === 'true';
export const API_ORIGIN = HOSTED_BUILD ? '' : (process.env.REACT_APP_API_URL ||
  (process.env.NODE_ENV === 'development' ? 'http://127.0.0.1:5000' : '')).replace(/\/+$/, '');
export const API_BASE_URL = `${API_ORIGIN}${CAMPUS_PATH}`;
export const ANDROID_DOWNLOAD_URL = process.env.REACT_APP_ANDROID_DOWNLOAD_URL || (HOSTED_BUILD || API_ORIGIN ? '' : '/EvacSense-Mobile.apk');
