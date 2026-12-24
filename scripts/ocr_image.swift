// Prints the text Apple Vision reads in an image, one line per row. Used by gen_teardown.py
// to refuse an After mockup that still carries baked copy. Usage: swift scripts/ocr_image.swift <image>
import Foundation
import Vision
import AppKit
let path = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ""
guard let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { exit(2) }
let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
try VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
for o in req.results ?? [] { if let t = o.topCandidates(1).first { print(t.string) } }
