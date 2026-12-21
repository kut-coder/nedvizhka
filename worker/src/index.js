const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-App-Password"
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" }
  });
}

function timingSafeEqual(a, b) {
  const left = String(a || "");
  const right = String(b || "");
  if (left.length !== right.length) return false;
  let out = 0;
  for (let i = 0; i < left.length; i += 1) out |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return out === 0;
}

function githubHeaders(env) {
  return {
    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "nedvizhka-api",
    "X-GitHub-Api-Version": "2022-11-28"
  };
}

function contentsUrl(env) {
  const path = encodeURIComponent(env.GITHUB_PATH || "data.json").replaceAll("%2F", "/");
  return `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/contents/${path}?ref=${encodeURIComponent(env.GITHUB_BRANCH || "main")}`;
}

async function readGithub(env) {
  if (env.GITHUB_TOKEN) {
    const response = await fetch(contentsUrl(env), { headers: githubHeaders(env) });
    if (response.status === 404) return { sha: "", data: null };
    if (!response.ok) throw new Error(`GitHub read failed: ${response.status}`);
    const payload = await response.json();
    const text = decodeURIComponent(escape(atob(payload.content.replace(/\n/g, ""))));
    return { sha: payload.sha, data: JSON.parse(text) };
  }

  const rawUrl = `https://raw.githubusercontent.com/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/${env.GITHUB_BRANCH || "main"}/${env.GITHUB_PATH || "data.json"}`;
  const response = await fetch(rawUrl, { headers: { "User-Agent": "nedvizhka-api" } });
  if (response.status === 404) return { sha: "", data: null };
  if (!response.ok) throw new Error(`GitHub read failed: ${response.status}`);
  return { sha: "", data: await response.json() };
}

async function writeGithub(env, data, sha) {
  const body = {
    message: `Обновление расходов, ревизия ${data.revision || ""}`.trim(),
    content: btoa(unescape(encodeURIComponent(JSON.stringify(data, null, 2) + "\n"))),
    branch: env.GITHUB_BRANCH || "main"
  };
  if (sha) body.sha = sha;
  const response = await fetch(contentsUrl(env).split("?")[0], {
    method: "PUT",
    headers: { ...githubHeaders(env), "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (response.status === 409 || response.status === 422) {
    return { conflict: true };
  }
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`GitHub write failed: ${response.status} ${detail}`);
  }
  const payload = await response.json();
  return { sha: payload.content.sha, data };
}

function validData(data) {
  return data
    && Array.isArray(data.objects)
    && Array.isArray(data.expenses)
    && Array.isArray(data.types)
    && data.categories
    && typeof data.categories === "object"
    && (!data.incomes || Array.isArray(data.incomes))
    && (!data.incomeCategories || Array.isArray(data.incomeCategories));
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    const url = new URL(request.url);
    if (url.pathname !== "/data") return json({ error: "Not found" }, 404);

    try {
      if (request.method === "GET") {
        const current = await readGithub(env);
        if (!current.data) return json({ error: "Файл data.json ещё не создан" }, 404);
        return json(current);
      }

      if (request.method === "PUT") {
        if (!timingSafeEqual(request.headers.get("X-App-Password"), env.APP_PASSWORD)) {
          return json({ error: "Неверный пароль" }, 401);
        }
        const payload = await request.json();
        if (!validData(payload.data)) return json({ error: "Некорректные данные" }, 400);

        const current = await readGithub(env);
        if (current.sha && payload.sha && payload.sha !== current.sha) {
          return json({ error: "conflict", sha: current.sha, data: current.data }, 409);
        }

        const saved = await writeGithub(env, payload.data, current.sha);
        if (saved.conflict) {
          const fresh = await readGithub(env);
          return json({ error: "conflict", sha: fresh.sha, data: fresh.data }, 409);
        }
        return json(saved);
      }

      return json({ error: "Method not allowed" }, 405);
    } catch (error) {
      return json({ error: error.message || "Server error" }, 500);
    }
  }
};
