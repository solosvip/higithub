// 输入框里贴的是不是网址：GitHub 仓库网址认出是哪个项目，别的网址要说清收不进来。
// 认法和服务器一致（packages/github 的 normalizeGitHubRepositoryUrl），不碰页面，测试直接用。

const reservedOwners = new Set(
  "about apps collections customer-stories enterprise events features issues login marketplace new notifications orgs organizations pricing pulls search settings sponsors topics trending users".split(
    " "
  )
);

/** 只取网址里能出现的字符：后面跟着的中文标点和说明不算进去 */
const urlChars = "[A-Za-z0-9\\-._~:/?#\\[\\]@!$&'()*+,;=%]";
// 不带 https 的也认，只认常见的域名后缀：「node.js/…」这类还是当词搜
const webAddress = new RegExp(
  `https?://${urlChars}+|(?<![A-Za-z0-9._/@-])(?:[A-Za-z0-9-]+\\.)+(?:com|org|net|io|cn|dev|app|co|cc)/${urlChars}*`,
  "i"
);
const sshAddress = /git@github\.com:([^/\s]+)\/([^/\s]+)/i;

function repository(owner, rawName) {
  if (!owner || !rawName) return null;
  const name = rawName.replace(/\.git$/i, "");
  if (reservedOwners.has(owner.toLowerCase())) return null;
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) return null;
  if (!/^[A-Za-z0-9_.-]+$/.test(name) || /^\.+$/.test(name)) return null;
  return {
    kind: "repo",
    owner,
    name,
    url: `https://github.com/${owner}/${name}`,
  };
}

/**
 * @returns null（不是网址，照常搜）
 *   | { kind: "repo", owner, name, url }
 *   | { kind: "other", account }（网址，但指不到一个仓库；account 是账号主页时的账号名）
 */
export function parseLink(input) {
  const text = String(input ?? "").trim();
  const ssh = sshAddress.exec(text);
  if (ssh) {
    return repository(ssh[1], ssh[2]) ?? { kind: "other", account: "" };
  }
  const found = webAddress.exec(text)?.[0].replace(/[.,;:!?)\]'"]+$/, "");
  if (!found) return null;
  let url;
  let segments;
  try {
    url = new URL(/^https?:/i.test(found) ? found : `https://${found}`);
    segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  // 「https://」后面还没打完
  if (!url.hostname.includes(".")) return null;
  if (!/^(www\.)?github\.com$/i.test(url.hostname)) {
    return { kind: "other", account: "" };
  }
  const [owner, name] = segments;
  const onlyAccount =
    owner && !name && !reservedOwners.has(owner.toLowerCase()) ? owner : "";
  return repository(owner, name) ?? { kind: "other", account: onlyAccount };
}
