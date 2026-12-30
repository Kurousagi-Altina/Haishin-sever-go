package main

import (
	"errors"
	"fmt"
	"image"
	"math"
	"sort"
	"strings"
)

// MahjongOCRScore is one final player score read from the Treyo scoreboard LCD.
type MahjongOCRScore struct {
	Value      int     `json:"value"`
	Position   string  `json:"position"` // "left", "top", "right", "bottom"
	Confidence float64 `json:"confidence"`
}

const (
	mjOCRMaxSide      = 1800
	mjOCRCanvasWidth  = 1600
	mjOCRCanvasHeight = 360
	mjOCRExpectedSum  = 100000

	// The LCD uses an italic seven-segment font. Glyph vertical strokes shift
	// left by about 0.205 * digit height from top to bottom.
	mjOCRShear       = 0.205
	mjOCRFrameAspect = 0.64

	// Samples used to find the local ink threshold for one digit.
	mjOCRSampleU = 32
	mjOCRSampleV = 50

	mjOCRSegmentOn          = 0.35
	mjOCRSegmentOff         = 0.35
	mjOCRMinDigitConfidence = 0.60
	mjOCRConfidenceCap      = 0.98
	mjOCRMinContrast        = 12.0
	mjOCRContrastFull       = 40.0
)

type mjOCRPoint struct {
	X, Y float64
}

type mjOCRQuad struct {
	TL, TR, BR, BL mjOCRPoint
}

type mjOCRGray struct {
	W, H int
	Pix  []uint8
}

type mjOCRLayout struct {
	Position string
	X0       float64 // horizontal centre of the first digit at mid-height
	Pitch    float64 // centre-to-centre digit spacing
	YTop     float64 // top of the digit glyphs
	Height   float64 // digit height
}

type mjOCRSegmentBox struct {
	U0, V0, U1, V1 float64
}

// Segment order is a, b, c, d, e, f, g (top, upper-right, lower-right,
// bottom, lower-left, upper-left, middle).
var mjOCRSegmentBoxes = [7]mjOCRSegmentBox{
	{0.26, 0.04, 0.74, 0.14}, // a top
	{0.76, 0.15, 0.93, 0.44}, // b upper-right
	{0.76, 0.55, 0.93, 0.85}, // c lower-right
	{0.26, 0.85, 0.74, 0.97}, // d bottom
	{0.07, 0.55, 0.24, 0.85}, // e lower-left
	{0.07, 0.15, 0.24, 0.44}, // f upper-left
	{0.26, 0.43, 0.74, 0.56}, // g middle
}

var mjOCRDigitPatterns = [10]string{
	"abcdef",  // 0
	"bc",      // 1
	"abdeg",   // 2
	"abcdg",   // 3
	"bcfg",    // 4
	"acdfg",   // 5
	"acdefg",  // 6
	"abc",     // 7
	"abcdefg", // 8
	"abcdfg",  // 9
}

// Layouts are relative to the rectified 1600x360 LCD canvas. They are for the
// Treyo scoreboard LCD shown in the reference photos: left/top/right scores
// use the smaller digits, the winner's score at bottom-centre is larger.
var mjOCRLayouts = [4]mjOCRLayout{
	{Position: "left", X0: 127.9, Pitch: 55.25, YTop: 157.5, Height: 81.5},
	{Position: "top", X0: 763.9, Pitch: 54.17, YTop: 22.5, Height: 79.5},
	{Position: "right", X0: 1304.9, Pitch: 55.0, YTop: 159.0, Height: 80.0},
	{Position: "bottom", X0: 651.5, Pitch: 98.83, YTop: 204.0, Height: 146.0},
}

// RecognizeMahjongScores reads the four final scores from a photo of the
// Treyo electronic mahjong scoreboard. The returned slice always contains
// left, top, right, bottom on success and the values must add up to 100000.
func RecognizeMahjongScores(img image.Image) ([]MahjongOCRScore, error) {
	return RecognizeMahjongScoresWithSum(img, mjOCRExpectedSum)
}

// RecognizeMahjongScoresWithSum also accepts a custom community's expected
// four-player total. The positional OCR rules remain identical to the default.
func RecognizeMahjongScoresWithSum(img image.Image, expectedSum int) ([]MahjongOCRScore, error) {
	if expectedSum < 4000 || expectedSum > 800000 || expectedSum%400 != 0 {
		return nil, fmt.Errorf("mahjong OCR: invalid expected score sum %d", expectedSum)
	}
	if img == nil {
		return nil, errors.New("mahjong OCR: nil image")
	}
	b := img.Bounds()
	if b.Dx() < 160 || b.Dy() < 120 {
		return nil, fmt.Errorf("mahjong OCR: image too small (%dx%d)", b.Dx(), b.Dy())
	}

	work := mjOCRDownscale(img, mjOCRMaxSide)
	quad, err := mjOCRDetectLCD(work)
	if err != nil {
		return nil, err
	}
	canvas := mjOCRRectify(work, quad)

	scores := make([]MahjongOCRScore, 0, len(mjOCRLayouts))
	sum := 0
	for _, layout := range mjOCRLayouts {
		value, conf, err := mjOCRReadScore(canvas, layout)
		if err != nil {
			return nil, err
		}
		scores = append(scores, MahjongOCRScore{
			Value:      value,
			Position:   layout.Position,
			Confidence: conf,
		})
		sum += value
	}

	if sum != expectedSum {
		parts := make([]string, 0, len(scores))
		for _, s := range scores {
			parts = append(parts, fmt.Sprintf("%s=%d", s.Position, s.Value))
		}
		return nil, fmt.Errorf("mahjong OCR: scores sum to %d, want %d (%s)", sum, expectedSum, strings.Join(parts, ", "))
	}
	return scores, nil
}

// mjOCRDownscale converts img to an RGBA working image no larger than maxSide.
// Bilinear sampling keeps thin LCD edges intact while avoiding work on full
// 12+ megapixel phone photos.
func mjOCRDownscale(img image.Image, maxSide int) *image.RGBA {
	b := img.Bounds()
	sw, sh := b.Dx(), b.Dy()
	scale := 1.0
	if sw > maxSide || sh > maxSide {
		scale = float64(maxSide) / float64(max(sw, sh))
	}
	dw := int(math.Round(float64(sw) * scale))
	dh := int(math.Round(float64(sh) * scale))
	if dw < 1 {
		dw = 1
	}
	if dh < 1 {
		dh = 1
	}
	out := image.NewRGBA(image.Rect(0, 0, dw, dh))
	sxScale := float64(sw) / float64(dw)
	syScale := float64(sh) / float64(dh)

	for y := 0; y < dh; y++ {
		fy := (float64(y)+0.5)*syScale - 0.5
		if fy < 0 {
			fy = 0
		}
		if fy > float64(sh-1) {
			fy = float64(sh - 1)
		}
		y0 := int(fy)
		y1 := y0 + 1
		if y1 >= sh {
			y1 = sh - 1
		}
		wy := fy - float64(y0)
		row := out.Pix[y*out.Stride:]
		for x := 0; x < dw; x++ {
			fx := (float64(x)+0.5)*sxScale - 0.5
			if fx < 0 {
				fx = 0
			}
			if fx > float64(sw-1) {
				fx = float64(sw - 1)
			}
			x0 := int(fx)
			x1 := x0 + 1
			if x1 >= sw {
				x1 = sw - 1
			}
			wx := fx - float64(x0)

			o := row[x*4 : x*4+4]
			r00, g00, b00, _ := img.At(b.Min.X+x0, b.Min.Y+y0).RGBA()
			r10, g10, b10, _ := img.At(b.Min.X+x1, b.Min.Y+y0).RGBA()
			r01, g01, b01, _ := img.At(b.Min.X+x0, b.Min.Y+y1).RGBA()
			r11, g11, b11, _ := img.At(b.Min.X+x1, b.Min.Y+y1).RGBA()
			w00 := (1 - wx) * (1 - wy)
			w10 := wx * (1 - wy)
			w01 := (1 - wx) * wy
			w11 := wx * wy
			o[0] = uint8((float64(r00)*w00 + float64(r10)*w10 + float64(r01)*w01 + float64(r11)*w11) / 257)
			o[1] = uint8((float64(g00)*w00 + float64(g10)*w10 + float64(g01)*w01 + float64(g11)*w11) / 257)
			o[2] = uint8((float64(b00)*w00 + float64(b10)*w10 + float64(b01)*w01 + float64(b11)*w11) / 257)
			o[3] = 255
		}
	}
	return out
}

// mjOCRDetectLCD finds the bright bluish LCD and fits its four edges as lines.
// This recovers the slightly skewed quadrilateral from a hand-held photo.
func mjOCRDetectLCD(work *image.RGBA) (mjOCRQuad, error) {
	w, h := work.Rect.Dx(), work.Rect.Dy()
	// 1 = bluish-white LCD seed, 2 = weaker cool-white pixel that may be
	// joined to a seed (recovers overexposed/clipped parts of the LCD).
	// The casing is warm beige, so it fails the blue-over-red tests.
	mask := make([]uint8, w*h)
	for y := 0; y < h; y++ {
		row := work.Pix[y*work.Stride:]
		for x := 0; x < w; x++ {
			r := int(row[x*4])
			g := int(row[x*4+1])
			b := int(row[x*4+2])
			if b > 140 && b-r > 12 && b-g > 3 && r+g+b > 360 {
				mask[y*w+x] = 1
			} else if b-r >= 3 && b-g >= 0 && b >= 235 && g >= 235 && r >= 180 && r < 252 && r+g+b > 650 {
				// Clipped highlights on the LCD lose the blue-green gap; accept
				// only bright, slightly cool, non-pure-white pixels next to seeds.
				mask[y*w+x] = 2
			}
		}
	}

	totalPixels := w * h
	minArea := totalPixels / 200 // 0.5%
	var bestPts []int
	bestArea := 0
	var bestX0, bestY0, bestX1, bestY1 int
	stack := make([]int, 0, 4096)

	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			i := y*w + x
			if mask[i] != 1 {
				continue
			}
			mask[i] = 0
			stack = append(stack[:0], i)
			pts := make([]int, 0, 1024)
			x0, y0, x1, y1 := x, y, x, y
			for len(stack) > 0 {
				j := stack[len(stack)-1]
				stack = stack[:len(stack)-1]
				pts = append(pts, j)
				xx := j % w
				yy := j / w
				if xx < x0 {
					x0 = xx
				}
				if xx > x1 {
					x1 = xx
				}
				if yy < y0 {
					y0 = yy
				}
				if yy > y1 {
					y1 = yy
				}
				if xx > 0 {
					if k := j - 1; mask[k] != 0 {
						mask[k] = 0
						stack = append(stack, k)
					}
				}
				if xx+1 < w {
					if k := j + 1; mask[k] != 0 {
						mask[k] = 0
						stack = append(stack, k)
					}
				}
				if yy > 0 {
					if k := j - w; mask[k] != 0 {
						mask[k] = 0
						stack = append(stack, k)
					}
				}
				if yy+1 < h {
					if k := j + w; mask[k] != 0 {
						mask[k] = 0
						stack = append(stack, k)
					}
				}
			}

			area := len(pts)
			bw := x1 - x0 + 1
			bh := y1 - y0 + 1
			if area < minArea || bw < 60 || bh < 20 {
				continue
			}
			aspect := float64(bw) / float64(bh)
			fill := float64(area) / float64(bw*bh)
			if aspect < 2.0 || aspect > 9.0 || fill < 0.45 {
				continue
			}
			if area > bestArea {
				bestArea = area
				bestX0, bestY0, bestX1, bestY1 = x0, y0, x1, y1
				bestPts = append(bestPts[:0], pts...)
			}
		}
	}

	if bestArea == 0 {
		return mjOCRQuad{}, errors.New("mahjong OCR: cannot locate the LCD scoreboard region")
	}

	// Per-column top/bottom and per-row left/right boundary points.
	colMin := make([]int, w)
	colMax := make([]int, w)
	for i := range colMin {
		colMin[i] = h
		colMax[i] = -1
	}
	rowMin := make([]int, h)
	rowMax := make([]int, h)
	for i := range rowMin {
		rowMin[i] = w
		rowMax[i] = -1
	}
	for _, j := range bestPts {
		x := j % w
		y := j / w
		if y < colMin[x] {
			colMin[x] = y
		}
		if y > colMax[x] {
			colMax[x] = y
		}
		if x < rowMin[y] {
			rowMin[y] = x
		}
		if x > rowMax[y] {
			rowMax[y] = x
		}
	}

	bw := float64(bestX1 - bestX0 + 1)
	bh := float64(bestY1 - bestY0 + 1)
	xStart := bestX0 + int(math.Round(bw*0.12))
	xEnd := bestX1 - int(math.Round(bw*0.12))
	yStart := bestY0 + int(math.Round(bh*0.18))
	yEnd := bestY1 - int(math.Round(bh*0.18))

	var topX, topY, botX, botY []float64
	for x := xStart; x <= xEnd; x++ {
		if colMax[x] < 0 {
			continue
		}
		topX = append(topX, float64(x))
		topY = append(topY, float64(colMin[x]))
		botX = append(botX, float64(x))
		botY = append(botY, float64(colMax[x]))
	}
	var leftX, leftY, rightX, rightY []float64
	for y := yStart; y <= yEnd; y++ {
		if rowMax[y] < 0 {
			continue
		}
		leftX = append(leftX, float64(rowMin[y]))
		leftY = append(leftY, float64(y))
		rightX = append(rightX, float64(rowMax[y]))
		rightY = append(rightY, float64(y))
	}

	// For sides, fit x = a*y + b by swapping the coordinates.
	topA, topB, okTop := mjOCRFitLine(topX, topY)
	botA, botB, okBot := mjOCRFitLine(botX, botY)
	leftA, leftB, okLeft := mjOCRFitLine(leftY, leftX)
	rightA, rightB, okRight := mjOCRFitLine(rightY, rightX)
	if !okTop || !okBot || !okLeft || !okRight {
		return mjOCRQuad{}, errors.New("mahjong OCR: LCD boundary is not clean enough to fit")
	}
	if math.Abs(topA) > 0.30 || math.Abs(botA) > 0.30 || math.Abs(leftA) > 0.35 || math.Abs(rightA) > 0.35 {
		return mjOCRQuad{}, errors.New("mahjong OCR: LCD skew is too large")
	}

	// Intersect y = topA*x + topB with x = leftA*y + leftB.
	intersect := func(yA, yB, xA, xB float64) (mjOCRPoint, bool) {
		den := 1 - yA*xA
		if math.Abs(den) < 1e-6 {
			return mjOCRPoint{}, false
		}
		y := (yA*xB + yB) / den
		x := xA*y + xB
		return mjOCRPoint{X: x, Y: y}, true
	}
	tl, ok1 := intersect(topA, topB, leftA, leftB)
	tr, ok2 := intersect(topA, topB, rightA, rightB)
	br, ok3 := intersect(botA, botB, rightA, rightB)
	bl, ok4 := intersect(botA, botB, leftA, leftB)
	if !ok1 || !ok2 || !ok3 || !ok4 {
		return mjOCRQuad{}, errors.New("mahjong OCR: failed to compute LCD corners")
	}

	q := mjOCRQuad{TL: tl, TR: tr, BR: br, BL: bl}
	if !mjOCRValidQuad(q, bestX0, bestY0, bestX1, bestY1) {
		return mjOCRQuad{}, fmt.Errorf("mahjong OCR: detected LCD quadrilateral is implausible (corners %.0f,%.0f %.0f,%.0f %.0f,%.0f %.0f,%.0f)", q.TL.X, q.TL.Y, q.TR.X, q.TR.Y, q.BR.X, q.BR.Y, q.BL.X, q.BL.Y)
	}
	return q, nil
}

// mjOCRFitLine fits y = a*x + b using iterative least squares with residual
// trimming so highlights or mask holes on the LCD edge do not bias the line.
func mjOCRFitLine(xs, ys []float64) (a, b float64, ok bool) {
	n := len(xs)
	if n < 8 {
		return 0, 0, false
	}
	active := make([]int, n)
	for i := range active {
		active[i] = i
	}
	for iter := 0; iter < 5; iter++ {
		var sx, sy, sxx, sxy float64
		for _, i := range active {
			x, y := xs[i], ys[i]
			sx += x
			sy += y
			sxx += x * x
			sxy += x * y
		}
		m := float64(len(active))
		den := m*sxx - sx*sx
		if math.Abs(den) < 1e-9 {
			return 0, 0, false
		}
		a = (m*sxy - sx*sy) / den
		b = (sy - a*sx) / m

		res := make([]float64, len(active))
		for i, idx := range active {
			res[i] = math.Abs(ys[idx] - (a*xs[idx] + b))
		}
		sort.Float64s(res)
		med := res[len(res)/2]
		madDev := make([]float64, len(res))
		for i, r := range res {
			madDev[i] = math.Abs(r - med)
		}
		sort.Float64s(madDev)
		mad := madDev[len(madDev)/2]
		thr := math.Max(1.0, med+3*math.Max(mad, 0.5))
		next := make([]int, 0, len(active))
		for _, idx := range active {
			if math.Abs(ys[idx]-(a*xs[idx]+b)) <= thr {
				next = append(next, idx)
			}
		}
		if len(next) == len(active) || len(next) < 8 {
			break
		}
		active = next
	}
	return a, b, true
}

func mjOCRValidQuad(q mjOCRQuad, bx0, by0, bx1, by1 int) bool {
	for _, p := range []mjOCRPoint{q.TL, q.TR, q.BR, q.BL} {
		if math.IsNaN(p.X) || math.IsNaN(p.Y) || math.IsInf(p.X, 0) || math.IsInf(p.Y, 0) {
			return false
		}
	}
	dist := func(a, b mjOCRPoint) float64 {
		return math.Hypot(a.X-b.X, a.Y-b.Y)
	}
	wt := dist(q.TL, q.TR)
	wb := dist(q.BL, q.BR)
	hl := dist(q.TL, q.BL)
	hr := dist(q.TR, q.BR)
	if wt < 80 || wb < 80 || hl < 30 || hr < 30 {
		return false
	}
	if wt/wb < 0.6 || wt/wb > 1.67 || hl/hr < 0.6 || hl/hr > 1.67 {
		return false
	}
	aspect := ((wt + wb) / 2) / ((hl + hr) / 2)
	if aspect < 2.0 || aspect > 9.0 {
		return false
	}
	if q.TL.X >= q.TR.X || q.BL.X >= q.BR.X || q.TL.Y >= q.BL.Y || q.TR.Y >= q.BR.Y {
		return false
	}
	if math.Abs(q.TR.Y-q.TL.Y) > 0.25*wt || math.Abs(q.BL.Y-q.BR.Y) > 0.25*wb ||
		math.Abs(q.BL.X-q.TL.X) > 0.25*hl || math.Abs(q.BR.X-q.TR.X) > 0.25*hr {
		return false
	}
	// The fitted lines meet slightly outside the rounded mask bbox; allow that,
	// but reject a wildly misplaced quadrilateral.
	bw := float64(bx1 - bx0 + 1)
	bh := float64(by1 - by0 + 1)
	marginX := bw * 0.15
	marginY := bh * 0.25
	for _, p := range []mjOCRPoint{q.TL, q.TR, q.BR, q.BL} {
		if p.X < float64(bx0)-marginX || p.X > float64(bx1)+marginX ||
			p.Y < float64(by0)-marginY || p.Y > float64(by1)+marginY {
			return false
		}
	}
	return true
}

type mjOCRHomography struct {
	a, b, c, d, e, f, g, h float64
}

// mjOCRComputeHomography returns the unit-square to quadrilateral mapping.
func mjOCRComputeHomography(q mjOCRQuad) (mjOCRHomography, bool) {
	x0, y0 := q.TL.X, q.TL.Y
	x1, y1 := q.TR.X, q.TR.Y
	x2, y2 := q.BR.X, q.BR.Y
	x3, y3 := q.BL.X, q.BL.Y
	dx1 := x1 - x2
	dx2 := x3 - x2
	dx3 := x0 - x1 + x2 - x3
	dy1 := y1 - y2
	dy2 := y3 - y2
	dy3 := y0 - y1 + y2 - y3
	var g, h float64
	if math.Abs(dx3) > 1e-9 || math.Abs(dy3) > 1e-9 {
		den := dx1*dy2 - dx2*dy1
		if math.Abs(den) < 1e-9 {
			return mjOCRHomography{}, false
		}
		g = (dx3*dy2 - dx2*dy3) / den
		h = (dx1*dy3 - dx3*dy1) / den
	}
	return mjOCRHomography{
		a: x1 - x0 + g*x1,
		b: x3 - x0 + h*x3,
		c: x0,
		d: y1 - y0 + g*y1,
		e: y3 - y0 + h*y3,
		f: y0,
		g: g,
		h: h,
	}, true
}

// mjOCRRectify warps the LCD quad to the canonical 1600x360 canvas and stores
// the ink-sensitive (R+G)/2 grey value for fast digit sampling.
func mjOCRRectify(work *image.RGBA, q mjOCRQuad) *mjOCRGray {
	hm, ok := mjOCRComputeHomography(q)
	if !ok {
		// Detection already validates the quad; keep a safe fallback.
		hm = mjOCRHomography{}
	}
	out := &mjOCRGray{W: mjOCRCanvasWidth, H: mjOCRCanvasHeight, Pix: make([]uint8, mjOCRCanvasWidth*mjOCRCanvasHeight)}
	for y := 0; y < out.H; y++ {
		v := (float64(y) + 0.5) / float64(out.H)
		for x := 0; x < out.W; x++ {
			u := (float64(x) + 0.5) / float64(out.W)
			den := hm.g*u + hm.h*v + 1
			if math.Abs(den) < 1e-9 {
				continue
			}
			sx := (hm.a*u + hm.b*v + hm.c) / den
			sy := (hm.d*u + hm.e*v + hm.f) / den
			val := mjOCRSampleGrayWork(work, sx, sy)
			out.Pix[y*out.W+x] = uint8(math.Round(val))
		}
	}
	return out
}

func mjOCRSampleGrayWork(work *image.RGBA, x, y float64) float64 {
	w, h := work.Rect.Dx(), work.Rect.Dy()
	if x < 0 {
		x = 0
	}
	if x > float64(w-1) {
		x = float64(w - 1)
	}
	if y < 0 {
		y = 0
	}
	if y > float64(h-1) {
		y = float64(h - 1)
	}
	x0 := int(x)
	y0 := int(y)
	x1 := x0 + 1
	y1 := y0 + 1
	if x1 >= w {
		x1 = w - 1
	}
	if y1 >= h {
		y1 = h - 1
	}
	wx := x - float64(x0)
	wy := y - float64(y0)
	p00 := work.Pix[y0*work.Stride+x0*4:]
	p10 := work.Pix[y0*work.Stride+x1*4:]
	p01 := work.Pix[y1*work.Stride+x0*4:]
	p11 := work.Pix[y1*work.Stride+x1*4:]
	g00 := float64(int(p00[0])+int(p00[1])) / 2
	g10 := float64(int(p10[0])+int(p10[1])) / 2
	g01 := float64(int(p01[0])+int(p01[1])) / 2
	g11 := float64(int(p11[0])+int(p11[1])) / 2
	return g00*(1-wx)*(1-wy) + g10*wx*(1-wy) + g01*(1-wx)*wy + g11*wx*wy
}

func mjOCRSampleGrayCanvas(c *mjOCRGray, x, y float64) float64 {
	if x < 0 {
		x = 0
	}
	if x > float64(c.W-1) {
		x = float64(c.W - 1)
	}
	if y < 0 {
		y = 0
	}
	if y > float64(c.H-1) {
		y = float64(c.H - 1)
	}
	x0 := int(x)
	y0 := int(y)
	x1 := x0 + 1
	y1 := y0 + 1
	if x1 >= c.W {
		x1 = c.W - 1
	}
	if y1 >= c.H {
		y1 = c.H - 1
	}
	wx := x - float64(x0)
	wy := y - float64(y0)
	g00 := float64(c.Pix[y0*c.W+x0])
	g10 := float64(c.Pix[y0*c.W+x1])
	g01 := float64(c.Pix[y1*c.W+x0])
	g11 := float64(c.Pix[y1*c.W+x1])
	return g00*(1-wx)*(1-wy) + g10*wx*(1-wy) + g01*(1-wx)*wy + g11*wx*wy
}

func mjOCRReadScore(c *mjOCRGray, layout mjOCRLayout) (int, float64, error) {
	digits := make([]int, 5)
	confidences := make([]float64, 5)
	for k := 0; k < 5; k++ {
		cx := layout.X0 + float64(k)*layout.Pitch
		segs, threshold, inkFrac, contrast, err := mjOCRSampleDigitSegments(c, cx, layout.YTop, layout.Height)
		if err != nil {
			return 0, 0, fmt.Errorf("mahjong OCR: %s digit %d: %w", layout.Position, k+1, err)
		}
		if inkFrac < 0.04 || inkFrac > 0.78 {
			return 0, 0, fmt.Errorf("mahjong OCR: %s digit %d: implausible ink coverage (%.2f, threshold %.0f)", layout.Position, k+1, inkFrac, threshold)
		}
		if contrast < mjOCRMinContrast {
			return 0, 0, fmt.Errorf("mahjong OCR: %s digit %d: insufficient contrast (%.1f)", layout.Position, k+1, contrast)
		}
		d, conf, err := mjOCRClassifySegments(segs)
		if err != nil {
			return 0, 0, fmt.Errorf("mahjong OCR: %s digit %d: %w", layout.Position, k+1, err)
		}
		contrastFactor := math.Max(0, math.Min(1, (contrast-mjOCRMinContrast)/mjOCRContrastFull))
		conf *= 0.75 + 0.25*contrastFactor
		if conf < mjOCRMinDigitConfidence {
			return 0, 0, fmt.Errorf("mahjong OCR: %s digit %d: low confidence (%.2f) for digit %d", layout.Position, k+1, conf, d)
		}
		digits[k] = d
		confidences[k] = conf
	}

	value := 0
	for _, d := range digits {
		value = value*10 + d
	}
	minConf := confidences[0]
	for _, c := range confidences[1:] {
		if c < minConf {
			minConf = c
		}
	}
	if minConf > mjOCRConfidenceCap {
		minConf = mjOCRConfidenceCap
	}
	return value, math.Round(minConf*1000) / 1000, nil
}

// mjOCRSampleDigitSegments samples the canonical italic glyph, computes a
// per-digit Otsu threshold, and returns ink occupancy for a..g.
func mjOCRSampleDigitSegments(c *mjOCRGray, cx, yTop, height float64) ([7]float64, float64, float64, float64, error) {
	var segs [7]float64
	frameW := mjOCRFrameAspect * height

	// Local Otsu threshold on a dense canonical grid.
	var grid [mjOCRSampleV][mjOCRSampleU]float64
	hist := [256]int{}
	total := 0
	for j := 0; j < mjOCRSampleV; j++ {
		v := (float64(j) + 0.5) / float64(mjOCRSampleV)
		for i := 0; i < mjOCRSampleU; i++ {
			u := (float64(i) + 0.5) / float64(mjOCRSampleU)
			sx := cx + (u-0.5)*frameW - mjOCRShear*height*(v-0.5)
			sy := yTop + v*height
			g := mjOCRSampleGrayCanvas(c, sx, sy)
			grid[j][i] = g
			bin := int(g + 0.5)
			if bin < 0 {
				bin = 0
			} else if bin > 255 {
				bin = 255
			}
			hist[bin]++
			total++
		}
	}
	threshold := mjOCROtsuThreshold(hist[:], total)
	if threshold <= 0 || threshold >= 255 {
		return segs, float64(threshold), 0, 0, errors.New("no separable ink/background levels")
	}
	var sumInk, sumBg float64
	var nInk, nBg int
	for j := 0; j < mjOCRSampleV; j++ {
		for i := 0; i < mjOCRSampleU; i++ {
			g := grid[j][i]
			if g < float64(threshold) {
				sumInk += g
				nInk++
			} else {
				sumBg += g
				nBg++
			}
		}
	}
	if nInk == 0 || nBg == 0 {
		return segs, float64(threshold), 0, 0, errors.New("blank digit area")
	}
	inkFrac := float64(nInk) / float64(total)
	contrast := sumBg/float64(nBg) - sumInk/float64(nInk)

	// Sample each seven-segment window from the canonical grid.
	boxLoop := func(b mjOCRSegmentBox) float64 {
		const nu, nv = 12, 12
		inkN := 0
		for jj := 0; jj < nv; jj++ {
			v := b.V0 + (float64(jj)+0.5)/nv*(b.V1-b.V0)
			row := int(v * mjOCRSampleV)
			if row < 0 {
				row = 0
			} else if row >= mjOCRSampleV {
				row = mjOCRSampleV - 1
			}
			for ii := 0; ii < nu; ii++ {
				u := b.U0 + (float64(ii)+0.5)/nu*(b.U1-b.U0)
				col := int(u * mjOCRSampleU)
				if col < 0 {
					col = 0
				} else if col >= mjOCRSampleU {
					col = mjOCRSampleU - 1
				}
				if grid[row][col] < float64(threshold) {
					inkN++
				}
			}
		}
		return float64(inkN) / (nu * nv)
	}
	for i, b := range mjOCRSegmentBoxes {
		segs[i] = boxLoop(b)
	}
	return segs, float64(threshold), inkFrac, contrast, nil
}

// mjOCROtsuThreshold returns a threshold t (pixels < t are ink) maximising the
// between-class variance of a 256-bin grey histogram.
func mjOCROtsuThreshold(hist []int, total int) int {
	if total == 0 {
		return 0
	}
	var sumAll float64
	for i, n := range hist {
		sumAll += float64(i * n)
	}
	var wB, sumB float64
	bestVar := -1.0
	bestT := 0
	for t := 1; t < len(hist); t++ {
		wB += float64(hist[t-1])
		sumB += float64((t - 1) * hist[t-1])
		wF := float64(total) - wB
		if wB == 0 || wF == 0 {
			continue
		}
		mB := sumB / wB
		mF := (sumAll - sumB) / wF
		v := wB * wF * (mB - mF) * (mB - mF)
		if v > bestVar {
			bestVar = v
			bestT = t
		}
	}
	return bestT
}

// mjOCRClassifySegments maps seven segment ink occupancies to a decimal digit.
// It is deliberately strict: an invalid bit pattern is an error rather than a
// nearest-match guess, and confidence falls when any segment is near the cut.
func mjOCRClassifySegments(segs [7]float64) (int, float64, error) {
	var pattern strings.Builder
	for i, occ := range segs {
		if occ >= mjOCRSegmentOn {
			pattern.WriteByte(byte('a' + i))
		}
	}
	got := pattern.String()
	digit := -1
	for d, want := range mjOCRDigitPatterns {
		if got == want {
			digit = d
			break
		}
	}
	if digit < 0 {
		return 0, 0, fmt.Errorf("unrecognized seven-segment pattern %q (a..g: %.2f %.2f %.2f %.2f %.2f %.2f %.2f)",
			got, segs[0], segs[1], segs[2], segs[3], segs[4], segs[5], segs[6])
	}

	onMin := 1.0
	offMax := 0.0
	for i, occ := range segs {
		ch := byte('a' + i)
		if strings.IndexByte(mjOCRDigitPatterns[digit], ch) >= 0 {
			if occ < onMin {
				onMin = occ
			}
		} else {
			if occ > offMax {
				offMax = occ
			}
		}
	}
	onSep := (onMin - mjOCRSegmentOn) / (1 - mjOCRSegmentOn)
	if onSep < 0 {
		onSep = 0
	} else if onSep > 1 {
		onSep = 1
	}
	offSep := (mjOCRSegmentOff - offMax) / mjOCRSegmentOff
	if offSep < 0 {
		offSep = 0
	} else if offSep > 1 {
		offSep = 1
	}
	quality := math.Min(onSep, offSep)
	conf := 0.55 + 0.43*quality
	if conf > mjOCRConfidenceCap {
		conf = mjOCRConfidenceCap
	}
	return digit, math.Round(conf*1000) / 1000, nil
}
