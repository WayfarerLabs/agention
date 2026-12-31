// The notice text the build supplies for one version of an npm package, in
// blocks its notice carries before any license file the build finds: first
// those quoted verbatim from the package's own files, which a test finds in
// the installed copy, then any its files do not hold.
export interface SuppliedNotice {
  quoted: readonly string[];
  ours?: readonly string[];
}

// suppliedNotices holds the notice text the build supplies for a version of
// an npm package because the package's own files do not give it to the
// build. The text names one version's files, so a new version needs its own,
// and a test fails while an entry names a version not installed. Two kinds of
// package need it:
//
// - One whose license text the build cannot find, either in no license file at
//   all or in one the Vite build's notices do not read. The build fails for
//   one with no entry (suppliedNotice in bundle.ts).
// - One that ports another work's code and does not carry that work's notice,
//   which only a review of its code can find.
export const suppliedNotices: Readonly<Record<string, SuppliedNotice>> = {
  // dist/dates/dates.js ports the date parsing of dayjs 1.11, and the package
  // has no notice of it: this is dayjs's license file.
  "@mermaid-js/diagram-gantt@13.0.0": {
    quoted: [],
    ours: [
      "Its date parsing is ported from dayjs, under the license below.",
      "MIT License",
      "Copyright (c) 2018-present, iamkun",
      "Permission is hereby granted, free of charge, to any person obtaining a copy\n" +
        'of this software and associated documentation files (the "Software"), to deal\n' +
        "in the Software without restriction, including without limitation the rights\n" +
        "to use, copy, modify, merge, publish, distribute, sublicense, and/or sell\n" +
        "copies of the Software, and to permit persons to whom the Software is\n" +
        "furnished to do so, subject to the following conditions:",
      "The above copyright notice and this permission notice shall be included in all\n" +
        "copies or substantial portions of the Software.",
      'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\n' +
        "IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\n" +
        "FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\n" +
        "AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\n" +
        "LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\n" +
        "OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\n" +
        "SOFTWARE.",
    ],
  },
  // @panzoom/panzoom's license file is MIT-License.txt, which the Vite build's
  // notices do not read: this is that file.
  "@panzoom/panzoom@4.6.2": {
    quoted: [
      "Copyright 2016-2019 Timmy Willison",
      "Permission is hereby granted, free of charge, to any person obtaining\n" +
        "a copy of this software and associated documentation files (the\n" +
        '"Software"), to deal in the Software without restriction, including\n' +
        "without limitation the rights to use, copy, modify, merge, publish,\n" +
        "distribute, sublicense, and/or sell copies of the Software, and to\n" +
        "permit persons to whom the Software is furnished to do so, subject to\n" +
        "the following conditions:",
      "The above copyright notice and this permission notice shall be\n" +
        "included in all copies or substantial portions of the Software.",
      'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,\n' +
        "EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF\n" +
        "MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND\n" +
        "NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE\n" +
        "LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION\n" +
        "OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION\n" +
        "WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.",
    ],
  },
};
