//! The Android app's next version, from the repository's "latest" release: is there one
//! (`latest.json`, which the desktop's updater reads too), and its file, checked against the
//! public key built in. Tauri's updater plugin does this on a desktop, but isn't there on a
//! phone. Installing it is Android's part (the app's `mobile/android_updater.rs`).

use std::time::Duration;

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// The app's place in latest.json (.github/latest-json.js).
const PLATFORM: &str = "android-aarch64";
const MAX_LIST: usize = 1024 * 1024;
const MAX_APP: usize = 300 * 1024 * 1024;
/// Given up after this long without any data.
const QUIET: Duration = Duration::from_secs(30);

/// A version to download.
#[derive(Debug, Clone, PartialEq)]
pub struct Release {
    pub version: String,
    url: String,
    signature: String,
}

/// The version the release at `endpoint` (latest.json) has for Android, if newer than `current`.
pub async fn newer(endpoint: &str, current: &str) -> Result<Option<Release>> {
    offered(&get(endpoint, MAX_LIST, |_| {}).await?, current)
}

/// The release's file, whole and signed for this version; `progress` is told each percent.
pub async fn download(release: &Release, public_key: &str, progress: impl FnMut(u8)) -> Result<Vec<u8>> {
    let file = get(&release.url, MAX_APP, progress).await?;
    verify(&file, release, public_key)?;
    Ok(file)
}

fn offered(list: &[u8], current: &str) -> Result<Option<Release>> {
    let list: serde_json::Value = serde_json::from_slice(list).context("the list of versions isn't readable")?;
    let version = list["version"].as_str().unwrap_or_default();
    let (Some(there), Some(here)) = (numbers(version), numbers(current)) else {
        bail!("\"{version}\" can't be compared with this version ({current})");
    };
    let file = &list["platforms"][PLATFORM];
    // (No file: a release made without the Android app.)
    let (Some(url), Some(signature)) = (file["url"].as_str(), file["signature"].as_str()) else { return Ok(None) };
    Ok((there > here).then(|| Release { version: version.into(), url: url.into(), signature: signature.into() }))
}

/// 0.2.150 as numbers, to compare; None for anything else (it names a file too).
fn numbers(version: &str) -> Option<Vec<u64>> {
    version.split('.').map(|n| n.bytes().all(|b| b.is_ascii_digit()).then(|| n.parse().ok())?).collect()
}

/// `file` is signed with the update key (both as Tauri writes them: minisign's files in base64),
/// and for this version: latest.json itself isn't signed, and could name an older file.
fn verify(file: &[u8], release: &Release, public_key: &str) -> Result<()> {
    let text = |b64: &str| -> Result<String> {
        Ok(String::from_utf8(base64::engine::general_purpose::STANDARD.decode(b64.trim())?)?)
    };
    let key = minisign_verify::PublicKey::decode(&text(public_key)?).map_err(|e| anyhow!("the update key built in isn't readable: {e}"))?;
    let signature = text(&release.signature)
        .and_then(|s| Ok(minisign_verify::Signature::decode(&s)?))
        .map_err(|e| anyhow!("the new version's signature isn't readable: {e:#}"))?;
    key.verify(file, &signature, false)
        .map_err(|_| anyhow!("the file isn't signed with this app's update key: it was damaged on the way, or isn't from the same place as this app"))?;
    match signature.trusted_comment().split('\t').find_map(|f| f.strip_prefix("version:")) {
        Some(v) if v == release.version => Ok(()),
        v => bail!("the file is signed as version {}, not {}", v.unwrap_or("unknown"), release.version),
    }
}

/// A file from the web (https only, redirects followed), at most `limit` bytes.
async fn get(url: &str, limit: usize, mut progress: impl FnMut(u8)) -> Result<Vec<u8>> {
    let mut url = url.to_string();
    for _ in 0..5 {
        let rest = url.strip_prefix("https://").ok_or_else(|| anyhow!("not an https address: {url}"))?;
        let (host, path) = rest.split_at(rest.find(['/', '?']).unwrap_or(rest.len()));
        let path = if path.starts_with('/') { path.to_string() } else { format!("/{path}") };
        let host = host.to_string();
        let (name, port) = host.rsplit_once(':').map_or((host.as_str(), Ok(443)), |(h, p)| (h, p.parse()));
        let port = port.map_err(|_| anyhow!("not an https address: {url}"))?;
        let tcp = tokio::time::timeout(QUIET, crate::net::connect(name, port))
            .await
            .map_err(|_| anyhow!("connecting to {host} timed out"))?
            .with_context(|| format!("connecting to {host}"))?;
        let name = tokio_rustls::rustls::pki_types::ServerName::try_from(name.to_string())?;
        let mut tls = tokio_rustls::TlsConnector::from(crate::imap::tls_config()).connect(name, tcp).await?;
        let (status, head, body) = exchange(&mut tls, &host, &path, limit, &mut progress).await?;
        match status {
            200 => return Ok(body),
            300..400 => {
                let to = header(&head, "location").ok_or_else(|| anyhow!("{host} redirects nowhere"))?;
                url = crate::icons::absolute(&to, &url).ok_or_else(|| anyhow!("{host} redirects to {to}"))?;
            }
            404 => bail!("{host} doesn't have the file: a new version may be on its way there now (try again in a few minutes), or the release was removed"),
            s => bail!("{host} answered {s}: it may be busy, or limiting requests from this network"),
        }
    }
    bail!("too many redirects")
}

fn header(head: &str, name: &str) -> Option<String> {
    head.lines().skip(1).find_map(|l| {
        let (k, v) = l.split_once(':')?;
        k.trim().eq_ignore_ascii_case(name).then(|| v.trim().to_string())
    })
}

/// One GET over `s`: status, head, body. `progress` is told how much of a good answer is there.
async fn exchange<S: AsyncRead + AsyncWrite + Unpin>(
    s: &mut S,
    host: &str,
    path: &str,
    limit: usize,
    progress: &mut impl FnMut(u8),
) -> Result<(u16, String, Vec<u8>)> {
    s.write_all(format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nAccept: */*\r\nAccept-Encoding: identity\r\nConnection: close\r\nUser-Agent: Email\r\n\r\n").as_bytes())
        .await?;
    s.flush().await?;
    let mut raw = Vec::new();
    let mut buf = vec![0u8; 64 * 1024];
    // Once its head is in: where the body starts, and its length.
    let mut body: Option<(usize, usize)> = None;
    let mut told = None;
    loop {
        let n = match tokio::time::timeout(QUIET, s.read(&mut buf)).await {
            Err(_) => bail!("{host} stopped sending"),
            Ok(Ok(n)) => n,
            // A server may close without TLS close_notify once it has sent everything.
            Ok(Err(_)) => 0,
        };
        if n == 0 {
            break;
        }
        raw.extend_from_slice(&buf[..n]);
        if raw.len() > limit {
            bail!("{host} sent more than expected");
        }
        if body.is_none()
            && let Some(at) = raw.windows(4).position(|w| w == b"\r\n\r\n")
        {
            let head = String::from_utf8_lossy(&raw[..at]);
            let ok = head.split(' ').nth(1) == Some("200");
            let length = header(&head, "content-length").and_then(|v| v.parse().ok()).filter(|n| ok && *n > 0);
            body = Some((at + 4, length.unwrap_or(0)));
        }
        if let Some((start, length @ 1..)) = body {
            let percent = ((raw.len() - start).min(length) * 100 / length) as u8;
            if told != Some(percent) {
                told = Some(percent);
                progress(percent);
            }
        }
    }
    crate::oauth::parse_response(&raw).with_context(|| format!("downloading from {host}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    // A key made for these tests alone, and what `tauri signer sign --app-version 0.2.9` wrote for
    // a file holding "the app\n".
    const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEM4OEIyNkUzMUE2N0VFRTMKUldUajdtY2E0eWFMeUtSeFh2UlhnOXAxTmpwZ0hGbkQ4dTVGRFMxSzdDc3F2TFBOck9vamlGaHkK";
    const SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVUajdtY2E0eWFMeUJLd1hEVFVqaFRaZmpzamN4bGRWU0V1R0xVU2ZYQkI5YTZNL0NNS21qOWZwUllNK2JySG5IZmovMERuZXRvVklucVI2V204UndXWEV2QXB0ek5Bbnd3PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4MDgyNDYxCWZpbGU6YXBwLmFwawl2ZXJzaW9uOjAuMi45CjdPMkd6WGxKZUtVRWNsKzdOcFlzOVJxYXUrSVF3VXZsckdpK2NZNFJSRVdzUStVZUVPZHN2TFUvZDlJRjJvYy9meFNLcTQ1N00zZFkzMy9ObWFLeUJnPT0K";
    const OTHER_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEM3OThGQUZCQjlGNkYwRjAKUldUdzhQYTUrL3FZeCtrdG5ERkxsRGFURmYxRG1PeURsTHhETGR6UlVUZnU5ZXhMQm9LSEVNcjEK";

    fn list(version: &str) -> Vec<u8> {
        serde_json::json!({
            "version": version,
            "platforms": {
                "linux-x86_64-deb": { "url": "https://example.com/Email.deb", "signature": "d" },
                "android-aarch64": { "url": "https://example.com/Email.apk", "signature": "s" },
            },
        })
        .to_string()
        .into_bytes()
    }

    #[test]
    fn only_a_newer_version_with_a_file_for_android_is_offered() {
        let r = offered(&list("0.2.10"), "0.2.9").unwrap().unwrap();
        assert_eq!((r.version.as_str(), r.url.as_str(), r.signature.as_str()), ("0.2.10", "https://example.com/Email.apk", "s"));
        for current in ["0.2.10", "0.2.11", "0.3.0", "1.0.0"] {
            assert_eq!(offered(&list("0.2.10"), current).unwrap(), None, "{current}");
        }
        // A release without the Android app, or a version that isn't one.
        assert_eq!(offered(br#"{"version":"0.2.10","platforms":{"linux-x86_64-deb":{"url":"u","signature":"s"}}}"#, "0.2.9").unwrap(), None);
        for bad in ["", "../0.2.10", "0.2.x", "0..1", "+1.0.0"] {
            assert!(offered(&list(bad), "0.2.9").is_err(), "{bad}");
        }
        assert!(offered(b"<html>", "0.2.9").is_err());
    }

    #[test]
    fn a_file_must_be_signed_with_the_key_built_in_and_for_its_version() {
        let release = |version: &str| Release { version: version.into(), url: String::new(), signature: SIGNATURE.into() };
        verify(b"the app\n", &release("0.2.9"), KEY).unwrap();
        let why = |r: Result<()>| r.unwrap_err().to_string();
        assert!(why(verify(b"another app\n", &release("0.2.9"), KEY)).contains("isn't signed with"));
        assert!(why(verify(b"the app\n", &release("0.2.9"), OTHER_KEY)).contains("isn't signed with"));
        // An older file named as a newer version.
        assert!(why(verify(b"the app\n", &release("0.2.10"), KEY)).contains("signed as version 0.2.9, not 0.2.10"));
        let unsigned = Release { signature: "".into(), ..release("0.2.9") };
        assert!(verify(b"the app\n", &unsigned, KEY).is_err());
    }

    /// What `exchange` makes of `answer`, sent in small pieces, and the percents it told.
    async fn answered(answer: Vec<u8>, limit: usize) -> (Result<(u16, String, Vec<u8>)>, Vec<u8>) {
        let (mut here, mut there) = tokio::io::duplex(64);
        let server = tokio::spawn(async move {
            let mut asked = vec![0u8; 4096];
            let n = there.read(&mut asked).await.unwrap();
            for piece in answer.chunks(50) {
                if there.write_all(piece).await.is_err() {
                    break;
                }
            }
            String::from_utf8_lossy(&asked[..n]).into_owned()
        });
        let mut told = Vec::new();
        let got = exchange(&mut here, "example.com", "/Email.apk", limit, &mut |p| told.push(p)).await;
        drop(here);
        assert!(server.await.unwrap().starts_with("GET /Email.apk HTTP/1.1\r\n"));
        (got, told)
    }

    #[tokio::test]
    async fn a_download_tells_how_far_it_is_and_one_cut_off_or_too_big_is_refused() {
        let file = vec![7u8; 1000];
        let whole = [b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n".as_slice(), &file].concat();
        let (got, told) = answered(whole.clone(), 5000).await;
        assert_eq!(got.unwrap().2, file);
        assert_eq!(told.last(), Some(&100));
        assert!(told.len() > 5 && told.is_sorted_by(|a, b| a < b), "each once, going up: {told:?}");
        // The connection dropped partway.
        assert!(answered(whole[..700].to_vec(), 5000).await.0.is_err());
        assert!(answered(whole, 500).await.0.unwrap_err().to_string().contains("more than expected"));
        // Another answer than the file: no progress.
        let (got, told) = answered(b"HTTP/1.1 302 Found\r\nLocation: https://example.net/x\r\nContent-Length: 4\r\n\r\nhere".to_vec(), 5000).await;
        let (status, head, _) = got.unwrap();
        assert_eq!((status, header(&head, "location").as_deref()), (302, Some("https://example.net/x")));
        assert!(told.is_empty());
    }
}
