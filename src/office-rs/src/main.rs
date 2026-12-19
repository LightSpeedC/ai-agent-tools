//! office: Word・Excel・PowerPoint・PDF の文字を、UTF-8 で標準出力へ出す (課題 i261218-01)。
//!
//! - doc・xls・ppt・docx・xlsx・pptx ほか: Windows の IFilter (LoadIFilter) で読む。
//!   IFilter は他社の部品で、固まる・落ちることがある。そのため 1 ファイルごとに、自分自身を
//!   `office --one <パス>` の子プロセスとして起こして読み、時間の上限 (--timeout) を過ぎたら子ごと止める。
//!   子が落ちても、ほかのファイルは読める。
//! - pdf: pdftotext (xpdf・poppler) を、-enc UTF-8 で子プロセスとして呼ぶ。無ければ、その理由を返す。
//!
//! 使い方: office [--timeout 秒] [--] <ファイル>...
//! 終了コード: 0 全部読めた / 1 読めないもの・途中までしか読めないものがあった / 2 使い方の誤り

use std::ffi::c_void;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use windows::core::{Interface, HSTRING, IUnknown, PWSTR};
use windows::Win32::Storage::IndexServer::{IFilter, LoadIFilter, STAT_CHUNK};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

const FILTER_E_END_OF_CHUNKS: i32 = 0x8004_1700u32 as i32;
const FILTER_E_NO_MORE_TEXT: i32 = 0x8004_1701u32 as i32;
const FILTER_E_EMBEDDING_UNAVAILABLE: i32 = 0x8004_1707u32 as i32;
const FILTER_E_LINK_UNAVAILABLE: i32 = 0x8004_1708u32 as i32;
const FILTER_S_LAST_TEXT: i32 = 0x0004_1709;
const CHUNK_TEXT: i32 = 1;
/// 初期化の旗は 0 にする。旧形式 (xls・ppt・doc) は、旗が 0 か、APPLY_INDEX_ATTRIBUTES (16) を含むときだけ文字が取れ、
/// 16 を含まない非 0 の旗 (1・2・4・8 の単独や 15) では、チャンクが 0 で何も取れない (実測。課題 i261218-01。
/// file-manager は旗 31 = 1|2|4|8|16 で全形式が取れた = m261218-05)
const INIT_FLAGS: u32 = 0;
/// 1 ファイルから取る文字数の上限 (UTF-16 の単位)。細工した文書で、メモリを使い切らないため
const MAX_UNITS: usize = 32 * 1024 * 1024;
/// 子の標準出力を受ける上限 (バイト)
const MAX_CHILD_BYTES: u64 = 192 * 1024 * 1024;
/// GetText が 0 文字を続けて返したときに、進まないとみなす回数
const MAX_EMPTY_READS: u32 = 1000;
const DEFAULT_TIMEOUT_SEC: u64 = 60;
/// 子の読みが途中までだったときの終了コード (子 → 親の約束)
const EXIT_PARTIAL: i32 = 4;
/// .doc で、IFilter が本文のチャンクを空で返したときの終了コード (子 → 親の約束)。日本語の doc で、段落の先頭の文字が欠ける (実測 12/19)
const EXIT_LOSSY: i32 = 5;

const USAGE: &str = "\
office: Word・Excel・PowerPoint・PDF の文字を UTF-8 で出す

使い方: office [--timeout 秒] [--] <ファイル>...

  doc xls ppt docx xlsx pptx など  Windows の IFilter で読む (1 ファイルごとに子プロセス)
  doc で IFilter が本文を落としたとき  Word の COM で読み直す (Word が要る。使えなければ、IFilter の分と理由を出して終了コード 1)
  pdf                             pdftotext -enc UTF-8 で読む (PATH に pdftotext が要る)
  --timeout 秒                    1 ファイルの時間の上限 (既定 60)
  --                              これ以降は、-- で始まる名前もファイルとして扱う
  ファイルが 2 つ以上のときは、各ファイルの前に「=== パス ===」の行を出す
  終了コード: 0 全部読めた / 1 読めないもの・途中までのものがあった / 2 使い方の誤り
";

fn main() {
	let mut timeout = DEFAULT_TIMEOUT_SEC;
	let mut files: Vec<String> = Vec::new();
	let mut one: Option<String> = None;
	let mut args = std::env::args().skip(1);
	while let Some(a) = args.next() {
		match a.as_str() {
			"-h" | "--help" => {
				print!("{USAGE}");
				return;
			}
			"--timeout" => match args.next().and_then(|v| v.parse::<u64>().ok()).filter(|v| *v > 0) {
				Some(v) => timeout = v,
				None => usage_error("--timeout には 1 以上の秒数を渡してください"),
			},
			// 内部用: 1 ファイルを IFilter で読む子プロセス
			"--one" => one = args.next(),
			"--" => {
				files.extend(args.by_ref());
			}
			s if s.starts_with("--") => usage_error(&format!("知らないオプションです: {s}")),
			_ => files.push(a),
		}
	}
	if let Some(p) = one {
		run_one(&p);
	}
	if files.is_empty() {
		usage_error("ファイルを指定してください");
	}

	let header = files.len() > 1;
	let mut failed = 0;
	let stdout = std::io::stdout();
	let mut out = stdout.lock();
	for f in &files {
		let (text, problem) = match read_file(f, Duration::from_secs(timeout)) {
			Ok(r) => r,
			Err(reason) => {
				failed += 1;
				eprintln!("office: {f}: {reason}");
				continue;
			}
		};
		if let Some(p) = problem {
			failed += 1;
			eprintln!("office: {f}: {p}");
		}
		if header {
			write_out(&mut out, format!("=== {f} ===\n").as_bytes());
		}
		write_out(&mut out, text.as_bytes());
		if !text.is_empty() && !text.ends_with('\n') {
			write_out(&mut out, b"\n");
		}
	}
	write_out_flush(&mut out);
	std::process::exit(if failed > 0 { 1 } else { 0 });
}

fn usage_error(msg: &str) -> ! {
	eprintln!("office: {msg}\n");
	eprint!("{USAGE}");
	std::process::exit(2);
}

/// 標準出力へ書く。出力先が閉じられたとき (`office a.docx | head`) は静かに終え、それ以外の失敗は 1 で終える
fn write_out(out: &mut impl Write, bytes: &[u8]) {
	if let Err(e) = out.write_all(bytes) {
		out_failed(e);
	}
}

fn write_out_flush(out: &mut impl Write) {
	if let Err(e) = out.flush() {
		out_failed(e);
	}
}

fn out_failed(e: std::io::Error) -> ! {
	if e.kind() == ErrorKind::BrokenPipe {
		std::process::exit(0);
	}
	eprintln!("office: 標準出力へ書けない ({e})");
	std::process::exit(1);
}

/// 1 ファイルを読む。Ok は (文字, 途中まで等の問題の理由)。Err は、読めなかった理由
fn read_file(path: &str, timeout: Duration) -> Result<(String, Option<String>), String> {
	let p = std::path::absolute(Path::new(path)).map_err(|e| format!("パスを解決できない ({e})"))?;
	match std::fs::metadata(&p) {
		Ok(m) if m.is_file() => {}
		Ok(_) => return Err("ファイルではない".to_string()),
		Err(e) if e.kind() == ErrorKind::NotFound => return Err("ファイルが無い".to_string()),
		Err(e) => return Err(format!("ファイルを調べられない ({e})")),
	}
	let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
	if ext == "pdf" {
		return read_pdf(&p, timeout).map(|t| (t, None));
	}
	read_by_child(&p, timeout)
}

struct ChildResult {
	code: Option<i32>,
	stdout: Vec<u8>,
	stderr: String,
}

/// 子プロセスを、時間の上限つきで流す。上限を過ぎたら、子を止めて理由を返す
fn run_child(mut cmd: Command, timeout: Duration) -> Result<ChildResult, std::io::Error> {
	let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
	let mut so = child.stdout.take().expect("piped");
	let mut se = child.stderr.take().expect("piped");
	let (tx_o, rx_o) = mpsc::channel();
	let (tx_e, rx_e) = mpsc::channel();
	std::thread::spawn(move || {
		let mut buf = Vec::new();
		let _ = (&mut so).take(MAX_CHILD_BYTES).read_to_end(&mut buf);
		let _ = tx_o.send(buf);
	});
	std::thread::spawn(move || {
		let mut buf = Vec::new();
		let _ = (&mut se).take(64 * 1024).read_to_end(&mut buf);
		let _ = tx_e.send(buf);
	});
	let deadline = Instant::now() + timeout;
	let status = loop {
		match child.try_wait()? {
			Some(s) => break Some(s),
			None if Instant::now() >= deadline => break None,
			None => std::thread::sleep(Duration::from_millis(20)),
		}
	};
	let Some(status) = status else {
		let _ = child.kill();
		let _ = child.wait();
		return Err(std::io::Error::new(ErrorKind::TimedOut, "timeout"));
	};
	let stdout = rx_o.recv_timeout(Duration::from_secs(5)).unwrap_or_default();
	let stderr = String::from_utf8_lossy(&rx_e.recv_timeout(Duration::from_secs(5)).unwrap_or_default()).into_owned();
	Ok(ChildResult { code: status.code(), stdout, stderr })
}

fn first_line(s: &str) -> String {
	s.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("").to_string()
}

/// CRLF・CR は LF にし、改ページ (pdftotext) は改行にする。1 回の走査で済ませる
fn normalize(s: &str) -> String {
	let mut out = String::with_capacity(s.len());
	let mut prev_cr = false;
	for c in s.chars() {
		match c {
			'\r' => {
				out.push('\n');
				prev_cr = true;
				continue;
			}
			'\n' if prev_cr => {}
			'\u{c}' => out.push('\n'),
			_ => out.push(c),
		}
		prev_cr = false;
	}
	out
}

fn read_pdf(path: &Path, timeout: Duration) -> Result<String, String> {
	let mut cmd = Command::new("pdftotext");
	cmd.args(["-enc", "UTF-8"]).arg(path).arg("-");
	match run_child(cmd, timeout) {
		Ok(r) if r.code == Some(0) => Ok(normalize(&String::from_utf8_lossy(&r.stdout))),
		Ok(r) => {
			let why = first_line(&r.stderr);
			Err(format!("pdftotext が読めなかった ({})", if why.is_empty() { "壊れている・パスワード付きなど" } else { &why }))
		}
		Err(e) if e.kind() == ErrorKind::NotFound => Err("pdftotext が見つからない (PATH に入れてください)".to_string()),
		Err(e) if e.kind() == ErrorKind::TimedOut => Err(format!("pdftotext が {} 秒で終わらない", timeout.as_secs())),
		Err(e) => Err(format!("pdftotext を起動できない ({e})")),
	}
}

/// Word を PowerShell から COM で起こし、読み取り専用で開いて本文を取る。IFilter が本文を落とした .doc の補い。
/// 起こした Word は、終わったら閉じる。時間の上限を過ぎたら、PowerShell が書いた Word の番号を指して止める
fn read_word(path: &Path, timeout: Duration) -> Result<String, String> {
	// 試験のときだけ効く: Word が無い環境の代わり
	if std::env::var_os("OFFICE_TEST_NO_WORD").is_some() {
		return Err("Word が使えない (試験用の切り替え)".to_string());
	}
	const SCRIPT: &str = "$ErrorActionPreference='Stop'; \
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false); \
$t0=Get-Date; $w=New-Object -ComObject Word.Application; \
try { Start-Sleep -Milliseconds 200; \
$pw=Get-Process WINWORD -ErrorAction SilentlyContinue | Where-Object {$_.StartTime -ge $t0.AddSeconds(-1)} | Select-Object -First 1; \
if($pw){ Set-Content -LiteralPath $env:OFFICE_WORD_PIDFILE -Value $pw.Id }; \
$w.Visible=$false; $w.DisplayAlerts=0; \
[object]$p=[string]$env:OFFICE_WORD_PATH; [object]$f=$false; [object]$ro=$true; \
$d=$w.Documents.Open([ref]$p,[ref]$f,[ref]$ro); \
[Console]::Out.Write($d.Content.Text); \
[object]$z=0; $d.Close([ref]$z) \
} finally { if($w.Documents.Count -eq 0){ $w.Quit() } }";
	let pidfile = std::env::temp_dir().join(format!("office-word-{}.pid", std::process::id()));
	let _ = std::fs::remove_file(&pidfile);
	let mut cmd = Command::new("powershell.exe");
	cmd.args(["-NoProfile", "-NonInteractive", "-Command", SCRIPT])
		.env("OFFICE_WORD_PATH", path)
		.env("OFFICE_WORD_PIDFILE", &pidfile);
	let result = run_child(cmd, timeout);
	if matches!(&result, Err(e) if e.kind() == ErrorKind::TimedOut) {
		// 起こした Word だけを、番号を指して止める
		if let Some(id) = std::fs::read_to_string(&pidfile).ok().and_then(|s| s.trim().parse::<u32>().ok()) {
			let _ = Command::new("taskkill").args(["/F", "/PID", &id.to_string()]).stdout(Stdio::null()).stderr(Stdio::null()).status();
		}
	}
	let _ = std::fs::remove_file(&pidfile);
	match result {
		Ok(r) if r.code == Some(0) => {
			let t = String::from_utf8_lossy(&r.stdout).into_owned();
			Ok(normalize(t.trim_start_matches('\u{feff}')))
		}
		Ok(r) => {
			let why = first_line(&r.stderr);
			Err(if why.is_empty() { "Word で開けなかった".to_string() } else { format!("Word で開けなかった: {why}") })
		}
		Err(e) if e.kind() == ErrorKind::NotFound => Err("powershell.exe が見つからない".to_string()),
		Err(e) if e.kind() == ErrorKind::TimedOut => Err(format!("Word が {} 秒で応えない", timeout.as_secs())),
		Err(e) => Err(format!("Word の読みを起動できない ({e})")),
	}
}

/// IFilter の読みを、自分自身の子プロセス (--one) に任せる
fn read_by_child(path: &Path, timeout: Duration) -> Result<(String, Option<String>), String> {
	let exe = std::env::current_exe().map_err(|e| format!("自分の場所を調べられない ({e})"))?;
	let mut cmd = Command::new(exe);
	cmd.arg("--one").arg(path);
	match run_child(cmd, timeout) {
		Ok(r) => match r.code {
			Some(0) => Ok((String::from_utf8_lossy(&r.stdout).into_owned(), None)),
			Some(EXIT_PARTIAL) => Ok((String::from_utf8_lossy(&r.stdout).into_owned(), Some(first_line(&r.stderr)))),
			// 本文が欠けた疑い: Word で読み直す。読めなければ、IFilter の分と、欠けた疑いを返す
			Some(EXIT_LOSSY) => match read_word(path, timeout) {
				Ok(t) => Ok((t, None)),
				Err(why) => Ok((String::from_utf8_lossy(&r.stdout).into_owned(), Some(format!("{} (Word でも読めなかった: {why})", first_line(&r.stderr))))),
			},
			Some(1) => Err(first_line(&r.stderr)),
			other => Err(format!("IFilter の読みが落ちた (終了コード {})", other.map_or("なし".to_string(), |c| format!("{:#X}", c as u32)))),
		},
		Err(e) if e.kind() == ErrorKind::TimedOut => Err(format!("IFilter が {} 秒で応えない", timeout.as_secs())),
		Err(e) => Err(format!("読みの子プロセスを起動できない ({e})")),
	}
}

/// 子プロセスの本体 (office --one <パス>)。文字を標準出力へ、理由を標準エラー出力へ出して終わる
fn run_one(path: &str) -> ! {
	// 試験のときだけ効く: 固まった IFilter の代わりに、止まったままになる (--timeout の試験用)
	if std::env::var_os("OFFICE_TEST_HANG").is_some() {
		loop {
			std::thread::sleep(Duration::from_secs(3600));
		}
	}
	let (text, mut warn, empty_chunks) = match filter_text(&PathBuf::from(path)) {
		Ok(r) => r,
		Err(reason) => {
			eprintln!("{reason}");
			std::process::exit(1);
		}
	};
	let stdout = std::io::stdout();
	let mut out = stdout.lock();
	write_out(&mut out, text.as_bytes());
	write_out_flush(&mut out);
	let is_doc = path.to_ascii_lowercase().ends_with(".doc");
	if warn.is_none() && is_doc && empty_chunks > 0 {
		eprintln!("本文が欠けている疑いがある (IFilter が空のチャンクを {empty_chunks} 個返した)");
		std::process::exit(EXIT_LOSSY);
	}
	match warn.take() {
		Some(w) => {
			eprintln!("{w}");
			std::process::exit(EXIT_PARTIAL);
		}
		None => std::process::exit(0),
	}
}

fn hex(hr: i32) -> String {
	format!("{:#010X}", hr as u32)
}

/// IFilter で文字を取る。Ok は (文字, 途中まで等の理由)
/// 戻りは (文字, 途中まで等の理由, 0 文字だった本文のチャンクの数)
fn filter_text(path: &Path) -> Result<(String, Option<String>, u32), String> {
	unsafe {
		let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
	}
	let wide = HSTRING::from(path.as_os_str());
	let filter = unsafe {
		let mut unknown: *mut c_void = std::ptr::null_mut();
		if let Err(e) = LoadIFilter(&wide, None, &mut unknown) {
			return Err(format!("開けない・または、この形式を読む IFilter が無い (HRESULT {})", hex(e.code().0)));
		}
		if unknown.is_null() {
			return Err("IFilter を得られなかった".to_string());
		}
		IUnknown::from_raw(unknown).cast::<IFilter>().map_err(|e| format!("IFilter を開けない ({e})"))?
	};
	let mut flags = 0u32;
	let hr = unsafe { filter.Init(INIT_FLAGS, &[], &mut flags) };
	if hr < 0 {
		return Err(format!("IFilter を初期化できない (壊れている・パスワード付きなど。HRESULT {})", hex(hr)));
	}
	let mut text: Vec<u16> = Vec::new();
	let mut buf = vec![0u16; 8192];
	let mut warn: Option<String> = None;
	let mut empty_reads = 0u32;
	let mut empty_chunks = 0u32;
	'chunks: loop {
		let mut stat = STAT_CHUNK::default();
		let hr = unsafe { filter.GetChunk(&mut stat) };
		if hr == FILTER_E_END_OF_CHUNKS {
			break;
		}
		if hr == FILTER_E_EMBEDDING_UNAVAILABLE || hr == FILTER_E_LINK_UNAVAILABLE {
			continue;
		}
		if hr < 0 {
			if text.is_empty() {
				return Err(format!("文字を取れない (壊れている・パスワード付きなど。HRESULT {})", hex(hr)));
			}
			warn = Some(format!("途中までしか読めなかった (GetChunk HRESULT {})", hex(hr)));
			break;
		}
		if stat.flags.0 & CHUNK_TEXT == 0 {
			continue;
		}
		let chunk_start = text.len();
		loop {
			let mut n = buf.len() as u32;
			let hr = unsafe { filter.GetText(&mut n, PWSTR(buf.as_mut_ptr())) };
			if hr == FILTER_E_NO_MORE_TEXT {
				break;
			}
			if hr < 0 {
				warn = Some(format!("途中までしか読めなかった (GetText HRESULT {})", hex(hr)));
				break 'chunks;
			}
			let n = (n as usize).min(buf.len());
			if n == 0 {
				empty_reads += 1;
				if empty_reads > MAX_EMPTY_READS {
					warn = Some("途中までしか読めなかった (IFilter が文字を返さなくなった)".to_string());
					break 'chunks;
				}
			} else {
				empty_reads = 0;
			}
			text.extend_from_slice(&buf[..n]);
			if text.len() >= MAX_UNITS {
				text.truncate(MAX_UNITS);
				// サロゲートペアの前半で切れたら、その 1 つを捨てる
				if matches!(text.last(), Some(u) if (0xD800..0xDC00).contains(u)) {
					text.pop();
				}
				warn = Some("途中までしか読めなかった (文字数の上限で打ち切った)".to_string());
				break 'chunks;
			}
			if hr == FILTER_S_LAST_TEXT {
				break;
			}
		}
		// チャンクの区切り (段落・セル・スライドの項目) は改行にする
		if text.len() == chunk_start {
			empty_chunks += 1;
		}
		text.push('\n' as u16);
	}
	let s = normalize(&String::from_utf16_lossy(&text));
	if warn.is_none() && s.trim().is_empty() {
		warn = Some("文字が 1 つも取れなかった (空の文書・パスワード付きなど)".to_string());
	}
	Ok((s, warn, empty_chunks))
}
