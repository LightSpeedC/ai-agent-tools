/**
 * 止める exe の名前として受けられる形か。
 * パスの区切り (/ \)・ワイルドカード (* ?)・引用符・空白・制御文字を含まず、.exe で終わる名前だけ。
 * 引数の検査と ini の読みの両方が使う (同じ基準で判定する)
 */
export function isValidExeName(name: string): boolean {
	if (!/\.exe$/i.test(name)) { return false; }
	if (name.length <= 4) { return false; }
	return !/[\\/*?"<>|:\s\x00-\x1f]/.test(name);
}
