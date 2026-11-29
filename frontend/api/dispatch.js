const { database, campusRecord, HttpError, ok } = require('../server/core.cjs');
const { accounts } = require('../server/accounts.cjs');
const { maps } = require('../server/maps.cjs');
const { drills } = require('../server/drills.cjs');
const { universityRegistration } = require('../server/university-registration.cjs');

module.exports = async function dispatch(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  try {
    const url = new URL(request.url, 'http://evacsense.local');
    const route = request.query?.route || url.searchParams.get('route');
    const campusId = request.query?.campus || url.searchParams.get('campus');
    if (typeof route !== 'string' || route.length > 220 || (campusId && typeof campusId !== 'string')) {
      throw new HttpError(404, 'EvacSense endpoint not found.');
    }
    if (route === 'university-registrations' && !campusId) {
      const result = await universityRegistration(request);
      return response.status(result.status).json(result.body);
    }
    const sql = database();
    let result;
    if (route === 'health' && request.method === 'GET') {
      await sql`select id from evac.campuses limit 1`;
      result = ok();
    } else {
      const campus = await campusRecord(sql, campusId);
      const payload = typeof request.body === 'string' ? JSON.parse(request.body) : request.body;
      const body = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
      const context = { request, method: request.method, route, query: url.searchParams, campus, sql, body };
      result = await accounts(context) || await maps(context) || await drills(context);
    }
    if (!result) throw new HttpError(404, 'EvacSense endpoint not found.');
    if (result.csv !== undefined) {
      response.setHeader('Content-Type', 'text/csv; charset=utf-8');
      response.setHeader('Content-Disposition', 'attachment; filename="evacsense-drill.csv"');
      return response.status(result.status).send(result.csv);
    }
    return response.status(result.status).json(result.body);
  } catch (error) {
    if (error instanceof HttpError) return response.status(error.status).json({ status: 'error', message: error.message });
    if (error instanceof SyntaxError) return response.status(400).json({ status: 'error', message: 'Send valid request data.' });
    if (error?.code === '23505') return response.status(409).json({ status: 'error', message: 'A record with that identifier is already on file.' });
    console.error('EvacSense request failed', error?.code || error?.name);
    return response.status(503).json({ status: 'error', message: 'EvacSense is temporarily unavailable.' });
  }
};
