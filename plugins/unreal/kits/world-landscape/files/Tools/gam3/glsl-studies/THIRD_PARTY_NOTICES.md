# Third-party notices (vendored terrain studies)

Copied from [gokayfem/glsl-studies THIRD_PARTY_NOTICES.md](https://github.com/gokayfem/glsl-studies/blob/main/THIRD_PARTY_NOTICES.md)
for the helpers that appear in the five terrain shaders under `studies/`.

## David Hoskins — Hash without Sine

Every vendored terrain study uses this hash. [Original shader](https://www.shadertoy.com/view/4djSRW)

```text
Copyright (c)2014 David Hoskins.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Stephen Hill’s ACES fitted transform is present in the full fragment shaders but is not executed: this
integration only evaluates `height(vec2)`.
