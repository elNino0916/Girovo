import CommonCrypto
import Foundation

/// scrypt (RFC 7914), as Node's crypto.scryptSync computes it: the key a
/// device profile is sealed with (lib/crypto-box.ts). Only for the check in
/// the background (BackgroundCheck); in the page the web view's compiled
/// JavaScript does it.
enum Scrypt {
    /// nil for a cost that is none, or that asks for more than 256 MB.
    static func key(password: Data, salt: Data, n: Int, r: Int, p: Int, length: Int) -> Data? {
        guard n > 1, n & (n - 1) == 0, n <= 1 << 20, (1...32).contains(r), (1...16).contains(p), (1...1024).contains(length),
              128 * r * n <= 256 << 20 else { return nil }
        guard var blocks = pbkdf2(password, salt, 128 * r * p) else { return nil }
        let words = 32 * r
        let table = UnsafeMutablePointer<UInt32>.allocate(capacity: words * n)
        let x = UnsafeMutablePointer<UInt32>.allocate(capacity: words)
        let y = UnsafeMutablePointer<UInt32>.allocate(capacity: words)
        defer {
            memset_s(table, words * n * 4, 0, words * n * 4)
            table.deallocate()
            x.deallocate()
            y.deallocate()
        }
        blocks.withUnsafeMutableBytes { bytes in
            for part in 0..<p {
                // Little-endian words, as every iPhone has them.
                let block = bytes.baseAddress! + part * 128 * r
                memcpy(x, block, words * 4)
                for i in 0..<n {
                    memcpy(table + i * words, x, words * 4)
                    mix(x, y, r)
                }
                for _ in 0..<n {
                    let j = Int(x[words - 16]) & (n - 1)
                    let row = table + j * words
                    for k in 0..<words { x[k] ^= row[k] }
                    mix(x, y, r)
                }
                memcpy(block, x, words * 4)
            }
        }
        return pbkdf2(password, blocks, length)
    }

    private static func pbkdf2(_ password: Data, _ salt: Data, _ length: Int) -> Data? {
        var out = Data(count: length)
        // An empty buffer has no address, and CommonCrypto wants one.
        let password = [CChar](password.map { CChar(bitPattern: $0) }) + [0]
        let salt = [UInt8](salt) + [0]
        let status = out.withUnsafeMutableBytes {
            CCKeyDerivationPBKDF(
                CCPBKDFAlgorithm(kCCPBKDF2), password, password.count - 1, salt, salt.count - 1,
                CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), 1, $0.bindMemory(to: UInt8.self).baseAddress!, length)
        }
        return status == Int32(kCCSuccess) ? out : nil
    }

    /// scryptBlockMix: `x` in, `x` out; `y` is room to work in.
    @inline(__always)
    private static func mix(_ x: UnsafeMutablePointer<UInt32>, _ y: UnsafeMutablePointer<UInt32>, _ r: Int) {
        var last = SIMD16<UInt32>(repeating: 0)
        for k in 0..<16 { last[k] = x[(2 * r - 1) * 16 + k] }
        for i in 0..<(2 * r) {
            let block = UnsafeRawPointer(x + i * 16).loadUnaligned(as: SIMD16<UInt32>.self)
            last = salsa(last ^ block)
            UnsafeMutableRawPointer(y + ((i & 1) * r + i >> 1) * 16).storeBytes(of: last, as: SIMD16<UInt32>.self)
        }
        memcpy(x, y, 128 * r)
    }

    /// Salsa20/8, on the matrix's diagonals: each step of a round is four lanes at once.
    @inline(__always)
    private static func salsa(_ input: SIMD16<UInt32>) -> SIMD16<UInt32> {
        typealias Row = SIMD4<UInt32>
        var a = Row(input[0], input[5], input[10], input[15])
        var b = Row(input[4], input[9], input[14], input[3])
        var c = Row(input[8], input[13], input[2], input[7])
        var d = Row(input[12], input[1], input[6], input[11])
        @inline(__always) func turn(_ v: Row, _ n: UInt32) -> Row { (v &<< n) | (v &>> (32 - n)) }
        @inline(__always) func quarter(_ a: inout Row, _ b: inout Row, _ c: inout Row, _ d: inout Row) {
            b ^= turn(a &+ d, 7)
            c ^= turn(b &+ a, 9)
            d ^= turn(c &+ b, 13)
            a ^= turn(d &+ c, 18)
        }
        for _ in 0..<4 {
            quarter(&a, &b, &c, &d)
            // Columns become rows: the lanes shift, and b and d change places.
            var e = Row(d[1], d[2], d[3], d[0])
            var f = Row(c[2], c[3], c[0], c[1])
            var g = Row(b[3], b[0], b[1], b[2])
            quarter(&a, &e, &f, &g)
            b = Row(g[1], g[2], g[3], g[0])
            c = Row(f[2], f[3], f[0], f[1])
            d = Row(e[3], e[0], e[1], e[2])
        }
        let out = SIMD16<UInt32>(
            a[0], d[1], c[2], b[3], b[0], a[1], d[2], c[3],
            c[0], b[1], a[2], d[3], d[0], c[1], b[2], a[3])
        return out &+ input
    }
}
