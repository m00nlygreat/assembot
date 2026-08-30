import http from "node:http";
import {
  buildCalendarSvg,
  buildIcsCalendar,
  renderCalendarPng,
} from "./calendar.js";
import {
  CALENDAR_TIME_ZONE,
  resolveCalendarRange,
} from "./calendar-range.js";

export const CALENDAR_SERVER_DEFAULT_HOST = "0.0.0.0";
export const CALENDAR_MAX_RANGE_DAYS = 62;
export const CALENDAR_STATUS_VALUES = ["all", "active", "closed"];
const CALENDAR_TITLE_CACHE_TTL_MS = 5 * 60 * 1_000;
const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
const QUERY_ROUTE = "/query";
const USER_CALENDAR_ROUTE_PATTERN = /^\/cal\/u([^/]+)\.(svg|png|ics)$/;
const SERVER_CALENDAR_ROUTE_PATTERN = /^\/cal\/([^/]+)\.(svg|png|ics)$/;

export function isValidUserId(userId) {
  return SNOWFLAKE_PATTERN.test(String(userId ?? ""));
}

export function isValidServerId(serverId) {
  return SNOWFLAKE_PATTERN.test(String(serverId ?? ""));
}

export function parseCalendarRoute(pathname) {
  const userMatch = USER_CALENDAR_ROUTE_PATTERN.exec(pathname);
  if (userMatch) {
    return { scope: "user", userId: userMatch[1], format: userMatch[2] };
  }

  const serverMatch = SERVER_CALENDAR_ROUTE_PATTERN.exec(pathname);
  if (serverMatch) {
    return { scope: "server", serverId: serverMatch[1], format: serverMatch[2] };
  }

  return null;
}

export function parseCalendarQuery(searchParams, now = Date.now()) {
  const from = readSingleQueryValue(searchParams, "from");
  const to = readSingleQueryValue(searchParams, "to");
  const status = readSingleQueryValue(searchParams, "status") || "all";
  if (!CALENDAR_STATUS_VALUES.includes(status)) {
    throw new RangeError("status must be all, active, or closed");
  }

  const range = resolveCalendarRange({
    now,
    timeZone: CALENDAR_TIME_ZONE,
    from,
    to,
  });
  if (range.days.length > CALENDAR_MAX_RANGE_DAYS) {
    throw new RangeError(`Calendar range cannot exceed ${CALENDAR_MAX_RANGE_DAYS} days`);
  }

  return { ...range, status };
}

export function createCalendarServer({
  store,
  port = 3_000,
  host = CALENDAR_SERVER_DEFAULT_HOST,
  now = () => Date.now(),
  resolveTitle = null,
} = {}) {
  if (
    !store
    || typeof store.listUserConfirmedPosts !== "function"
    || typeof store.listGuildConfirmedPosts !== "function"
  ) {
    throw new Error("Calendar server requires a compatible store");
  }
  const titleCache = new Map();

  const server = http.createServer((request, response) => {
    void handleCalendarRequest(request, response, { store, now, resolveTitle, titleCache }).catch((error) => {
      console.error("http_request_failed", error);
      sendResponse(response, request.method, 500, "text/plain; charset=utf-8", "요청을 처리하지 못했습니다.\n");
    });
  });
  let startPromise = null;

  return {
    server,
    async start() {
      if (server.listening) return server.address();
      if (startPromise) return startPromise;

      startPromise = new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server.off("error", onError);
          resolve(server.address());
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, host);
      }).finally(() => {
        startPromise = null;
      });
      return startPromise;
    },
    async close() {
      if (startPromise) {
        await startPromise.catch(() => null);
      }
      if (!server.listening) return;
      server.closeIdleConnections?.();
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error && error.code !== "ERR_SERVER_NOT_RUNNING") {
            reject(error);
            return;
          }
          resolve();
        });
      });
    },
  };
}

export async function handleCalendarRequest(request, response, {
  store,
  now = () => Date.now(),
  resolveTitle = null,
  titleCache = null,
} = {}) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    sendResponse(response, request.method, 405, "text/plain; charset=utf-8", "GET 요청만 지원합니다.\n", {
      Allow: "GET, HEAD",
    });
    return;
  }

  let url;
  try {
    url = new URL(request.url || "/", "http://assembot.local");
  } catch {
    sendResponse(response, request.method, 400, "text/plain; charset=utf-8", "잘못된 요청 경로입니다.\n");
    return;
  }

  if (url.pathname === QUERY_ROUTE) {
    await handleQueryRequest(request, response, { store, url });
    return;
  }

  const route = parseCalendarRoute(url.pathname);
  if (!route) {
    sendResponse(response, request.method, 404, "text/plain; charset=utf-8", "요청한 경로를 찾을 수 없습니다.\n");
    return;
  }
  const isUserCalendar = route.scope === "user";
  const ownerId = isUserCalendar ? route.userId : route.serverId;
  const isValidOwnerId = isUserCalendar ? isValidUserId(ownerId) : isValidServerId(ownerId);
  if (!isValidOwnerId) {
    sendResponse(
      response,
      request.method,
      400,
      "text/plain; charset=utf-8",
      isUserCalendar ? "잘못된 사용자 ID입니다.\n" : "잘못된 서버 ID입니다.\n",
    );
    return;
  }

  const requestNowValue = typeof now === "function" ? now() : now;
  const requestNow = requestNowValue instanceof Date ? requestNowValue.getTime() : Number(requestNowValue);
  if (!Number.isFinite(requestNow)) throw new Error("Invalid calendar request time");

  let calendarQuery;
  try {
    calendarQuery = parseCalendarQuery(url.searchParams, requestNow);
  } catch (error) {
    sendResponse(response, request.method, 400, "text/plain; charset=utf-8", `${error.message}\n`);
    return;
  }

  const queryOptions = {
    startAt: calendarQuery.startAt,
    endAt: calendarQuery.endAt,
    now: requestNow,
    timeZone: CALENDAR_TIME_ZONE,
    status: calendarQuery.status,
    includeUnscheduled: route.format !== "ics",
  };
  const posts = isUserCalendar
    ? store.listUserConfirmedPosts(route.userId, queryOptions)
    : store.listGuildConfirmedPosts(route.serverId, queryOptions);
  const downloadPrefix = isUserCalendar ? `u${route.userId}` : route.serverId;
  const contentDisposition = route.format === "ics" ? "attachment" : "inline";
  const commonHeaders = {
    "Cache-Control": "no-store",
    "Content-Disposition": `${contentDisposition}; filename="assembot-${downloadPrefix}.${route.format}"`,
    "X-Content-Type-Options": "nosniff",
    "X-Assembot-Calendar-From": calendarQuery.startKey,
    "X-Assembot-Calendar-To": calendarQuery.endKey,
    "X-Assembot-Calendar-Status": calendarQuery.status,
  };
  const title = await resolveCalendarTitle(route, resolveTitle, titleCache);

  if (route.format === "ics") {
    sendResponse(
      response,
      request.method,
      200,
      "text/calendar; charset=utf-8",
      buildIcsCalendar(
        posts,
        isUserCalendar
          ? { userId: route.userId, now: requestNow, title: title || undefined }
          : { serverId: route.serverId, now: requestNow, title: title || undefined },
      ),
      commonHeaders,
    );
    return;
  }

  const svg = buildCalendarSvg(posts, requestNow, {
    ...(isUserCalendar ? { userId: route.userId } : { serverId: route.serverId }),
    title: title || undefined,
    range: calendarQuery,
  });
  if (route.format === "svg") {
    sendResponse(response, request.method, 200, "image/svg+xml; charset=utf-8", svg, commonHeaders);
    return;
  }

  sendResponse(response, request.method, 200, "image/png", renderCalendarPng(svg), commonHeaders);
}

export function handleQueryRequest(request, response, { store, url = null } = {}) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    sendResponse(response, request.method, 405, "text/plain; charset=utf-8", "GET 요청만 지원합니다.\n", {
      Allow: "GET, HEAD",
    });
    return;
  }

  if (!store || typeof store.executeQuery !== "function") {
    throw new Error("Query handler requires a compatible store");
  }

  const parsedUrl = url || new URL(request.url || "/", "http://assembot.local");
  let query;
  try {
    query = readQueryParameter(parsedUrl.searchParams);
  } catch (error) {
    sendResponse(response, request.method, 400, "text/plain; charset=utf-8", `${error.message}\n`);
    return;
  }

  if (!query) {
    sendResponse(response, request.method, 400, "text/plain; charset=utf-8", "query 파라미터가 필요합니다.\n");
    return;
  }

  try {
    const result = store.executeQuery(query);
    sendJsonResponse(response, request.method, 200, result);
  } catch (error) {
    console.error("query_request_failed", { query, error });
    sendJsonResponse(response, request.method, 400, { error: error.message || "쿼리를 실행하지 못했습니다." });
  }
}

function readSingleQueryValue(searchParams, name) {
  const values = searchParams.getAll(name);
  if (values.length > 1) throw new RangeError(`${name} may be specified only once`);
  const value = values[0]?.trim();
  return value || null;
}

function readQueryParameter(searchParams) {
  const values = [...searchParams.entries()]
    .filter(([name]) => name.toLowerCase() === "query")
    .map(([, value]) => value);
  if (values.length > 1) throw new RangeError("query may be specified only once");
  return values[0]?.trim() ? values[0] : null;
}

async function resolveCalendarTitle(route, resolveTitle, titleCache) {
  if (typeof resolveTitle !== "function") return null;

  const isUserCalendar = route.scope === "user";
  const ownerId = isUserCalendar ? route.userId : route.serverId;
  const cacheKey = `${route.scope}:${ownerId}`;
  const cached = titleCache?.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.title;

  try {
    const result = await resolveTitle(
      isUserCalendar
        ? { scope: "user", userId: route.userId }
        : { scope: "server", serverId: route.serverId },
    );
    const title = typeof result === "string" ? result : result?.name;
    if (!title?.trim()) return null;
    const normalizedTitle = title.trim();
    titleCache?.set(cacheKey, {
      title: normalizedTitle,
      expiresAt: Date.now() + CALENDAR_TITLE_CACHE_TTL_MS,
    });
    return normalizedTitle;
  } catch {
    return null;
  }
}

function sendResponse(response, method, statusCode, contentType, body, headers = {}) {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8");
  response.writeHead(statusCode, {
    "Content-Type": contentType,
    "Content-Length": buffer.length,
    ...headers,
  });
  response.end(method === "HEAD" ? undefined : buffer);
}

function sendJsonResponse(response, method, statusCode, body) {
  sendResponse(
    response,
    method,
    statusCode,
    "application/json; charset=utf-8",
    JSON.stringify(body ?? null),
    {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  );
}
