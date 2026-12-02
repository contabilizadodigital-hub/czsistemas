import Foundation
import PDFKit

// Agrupa palavras nas linhas e colunas visuais das tabelas do relatório.
let input = FileHandle.standardInput.readDataToEndOfFile()
guard let document = PDFDocument(data: input), !document.isLocked, document.pageCount <= 150 else { exit(1) }
for index in 0..<document.pageCount {
    guard let page = document.page(at: index), let text = page.string as NSString? else { continue }
    var lines: [Int: [(CGRect,String)]] = [:]
    let bounds = NSRange(location: 0, length: text.length)
    let words = try NSRegularExpression(pattern: #"\S+"#)
    words.enumerateMatches(in: text as String, range: bounds) { match, _, _ in
        guard let range = match?.range, let word = page.selection(for: range) else { return }
        let box = word.bounds(for: page)
        guard box.width.isFinite, box.midY.isFinite, box.width > 0 else { return }
        let line = Int((box.midY / 3).rounded())
        lines[line, default: []].append((box,text.substring(with: range)))
    }
    for key in lines.keys.sorted(by: >) {
        let words = lines[key]!.sorted { $0.0.minX < $1.0.minX }
        var output = ""
        var right: CGFloat?
        for (box,word) in words {
            if let edge = right { output += box.minX - edge > max(7, box.height * 0.65) ? "\t" : " " }
            output += word
            right = box.maxX
        }
        print(output)
    }
}
