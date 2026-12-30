package main

import (
	"bytes"
	"errors"
	"image"
	"image/jpeg"
	"os"
	"strings"
	"testing"
)

func TestMahjongOCRRecognizeSample(t *testing.T) {
	var path string
	for _, p := range []string{
		"../testdata/mahjong/scoreboard.jpeg",
		"testdata/mahjong/scoreboard.jpeg",
	} {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			path = p
			break
		}
	}
	if path == "" {
		t.Skip("sample photo testdata/mahjong/scoreboard.jpeg not present")
	}

	f, err := os.Open(path)
	if err != nil {
		t.Fatalf("open sample: %v", err)
	}
	defer f.Close()
	img, err := jpeg.Decode(f)
	if err != nil {
		t.Fatalf("decode sample: %v", err)
	}

	scores, err := RecognizeMahjongScores(img)
	if err != nil {
		t.Fatalf("RecognizeMahjongScores(sample): %v", err)
	}
	wantPos := []string{"left", "top", "right", "bottom"}
	wantVal := []int{35800, 24100, 29600, 10500}
	if len(scores) != 4 {
		t.Fatalf("got %d scores, want 4: %+v", len(scores), scores)
	}
	sum := 0
	for i, s := range scores {
		if s.Position != wantPos[i] {
			t.Errorf("scores[%d].Position = %q, want %q", i, s.Position, wantPos[i])
		}
		if s.Value != wantVal[i] {
			t.Errorf("scores[%d] (%s) = %d, want %d", i, s.Position, s.Value, wantVal[i])
		}
		if s.Confidence < 0.6 || s.Confidence > 0.98 {
			t.Errorf("scores[%d] (%s) confidence = %.3f, want in [0.6, 0.98]", i, s.Position, s.Confidence)
		}
		sum += s.Value
	}
	if sum != 100000 {
		t.Errorf("sum = %d, want 100000", sum)
	}
	t.Logf("recognized: left=%d top=%d right=%d bottom=%d (confidence left=%.3f top=%.3f right=%.3f bottom=%.3f)",
		scores[0].Value, scores[1].Value, scores[2].Value, scores[3].Value,
		scores[0].Confidence, scores[1].Confidence, scores[2].Confidence, scores[3].Confidence)
}

func TestMahjongOCRRecognizeBrowserSizedSample(t *testing.T) {
	f, err := os.Open("../testdata/mahjong/scoreboard.jpeg")
	if err != nil {
		t.Skip("sample scoreboard photo not present")
	}
	img, err := jpeg.Decode(f)
	f.Close()
	if err != nil {
		t.Fatal(err)
	}
	normalized := mjOCRDownscale(img, 2600)
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, normalized, &jpeg.Options{Quality: 90}); err != nil {
		t.Fatal(err)
	}
	resized, err := jpeg.Decode(&encoded)
	if err != nil {
		t.Fatal(err)
	}
	scores, err := RecognizeMahjongScores(resized)
	if err != nil {
		t.Fatalf("recognize after browser-style resize: %v", err)
	}
	want := []int{35800, 24100, 29600, 10500}
	for i, score := range scores {
		if score.Value != want[i] {
			t.Errorf("score %d = %d, want %d", i, score.Value, want[i])
		}
	}
}

func mjOCRTestSamplePath(name string) string {
	for _, p := range []string{
		"../testdata/mahjong/" + name,
		"testdata/mahjong/" + name,
	} {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	return ""
}

// TestMahjongOCRRecognizeAdditionalSamples covers hand-held photos at
// different distances and angles. The photos are local reference material
// (testdata/mahjong is gitignored), so each case is skipped when absent.
func TestMahjongOCRRecognizeAdditionalSamples(t *testing.T) {
	cases := []struct {
		file string
		want [4]int // left, top, right, bottom
	}{
		{"scoreboard_171827.jpg", [4]int{10500, 35800, 24100, 29600}},
		{"scoreboard_171832.jpg", [4]int{10500, 35800, 24100, 29600}},
		{"scoreboard_235433.jpg", [4]int{19400, 25600, 21300, 33700}},
		{"scoreboard_235435.jpg", [4]int{19400, 25600, 21300, 33700}},
	}
	ran := 0
	for _, tc := range cases {
		path := mjOCRTestSamplePath(tc.file)
		if path == "" {
			continue
		}
		f, err := os.Open(path)
		if err != nil {
			t.Fatalf("open %s: %v", tc.file, err)
		}
		img, err := jpeg.Decode(f)
		f.Close()
		if err != nil {
			t.Fatalf("decode %s: %v", tc.file, err)
		}
		scores, err := RecognizeMahjongScores(img)
		if err != nil {
			t.Errorf("%s: RecognizeMahjongScores: %v", tc.file, err)
			continue
		}
		if len(scores) != 4 {
			t.Errorf("%s: got %d scores, want 4", tc.file, len(scores))
			continue
		}
		wantPos := []string{"left", "top", "right", "bottom"}
		sum := 0
		for i, s := range scores {
			if s.Position != wantPos[i] {
				t.Errorf("%s: scores[%d].Position = %q, want %q", tc.file, i, s.Position, wantPos[i])
			}
			if s.Value != tc.want[i] {
				t.Errorf("%s: %s = %d, want %d", tc.file, s.Position, s.Value, tc.want[i])
			}
			if s.Confidence < 0.6 || s.Confidence > 0.98 {
				t.Errorf("%s: %s confidence = %.3f, want in [0.6, 0.98]", tc.file, s.Position, s.Confidence)
			}
			sum += s.Value
		}
		if sum != 100000 {
			t.Errorf("%s: sum = %d, want 100000", tc.file, sum)
		}
		ran++
		t.Logf("%s: left=%d top=%d right=%d bottom=%d", tc.file, scores[0].Value, scores[1].Value, scores[2].Value, scores[3].Value)
	}
	if ran == 0 {
		t.Skip("additional local scoreboard samples not present")
	}
}

func mjOCRTestPattern(d int) [7]float64 {
	var segs [7]float64
	for i := range segs {
		segs[i] = 0.02
	}
	for _, ch := range mjOCRDigitPatterns[d] {
		segs[ch-'a'] = 0.86
	}
	return segs
}

func TestMahjongOCRClassifySegments(t *testing.T) {
	for d := 0; d <= 9; d++ {
		got, conf, err := mjOCRClassifySegments(mjOCRTestPattern(d))
		if err != nil {
			t.Fatalf("digit %d: unexpected error: %v", d, err)
		}
		if got != d {
			t.Errorf("digit %d classified as %d", d, got)
		}
		if conf < 0.8 || conf > mjOCRConfidenceCap {
			t.Errorf("digit %d confidence = %.3f, want in [0.8, %.2f]", d, conf, mjOCRConfidenceCap)
		}
	}

	// A valid pattern whose segments sit close to the decision boundary should
	// classify but carry lower confidence than a clean digit.
	amb := mjOCRTestPattern(1)
	amb[1] = 0.42 // b
	amb[2] = 0.42 // c
	amb[0] = 0.25 // a (off)
	got, conf, err := mjOCRClassifySegments(amb)
	if err != nil {
		t.Fatalf("ambiguous 1: unexpected error: %v", err)
	}
	if got != 1 {
		t.Fatalf("ambiguous 1 classified as %d", got)
	}
	if conf >= 0.8 {
		t.Fatalf("ambiguous 1 confidence = %.3f, want clearly below clean digit", conf)
	}

	// Invalid seven-segment patterns must be rejected, never mapped to the
	// nearest digit.
	zeroMissingTop := mjOCRTestPattern(0)
	zeroMissingTop[0] = 0.0 // bcdef
	invalid := map[string][7]float64{
		"empty":            {},
		"abcde":            {0.9, 0.9, 0.9, 0.9, 0.9, 0.0, 0.0},
		"zero missing top": zeroMissingTop,
	}
	for name, segs := range invalid {
		if d, _, err := mjOCRClassifySegments(segs); err == nil {
			t.Errorf("%s pattern accepted as digit %d, want error", name, d)
		}
	}
}

func TestMahjongOCROtsuThreshold(t *testing.T) {
	var hist [256]int
	for i := 0; i < 100; i++ {
		hist[40]++
		hist[210]++
	}
	thr := mjOCROtsuThreshold(hist[:], 200)
	if thr <= 40 || thr > 210 {
		t.Fatalf("Otsu threshold = %d, want between the two modes", thr)
	}
}

func TestMahjongOCRErrors(t *testing.T) {
	if _, err := RecognizeMahjongScoresWithSum(nil, 100001); err == nil {
		t.Error("invalid expected sum: want error")
	}
	if got := mahjongOCRErrorMessage(errors.New("mahjong OCR: cannot locate the LCD scoreboard region")); !strings.Contains(got, "完整入镜") {
		t.Errorf("LCD error is not actionable Chinese guidance: %q", got)
	}
	if got := mahjongOCRErrorMessage(errors.New("mahjong OCR: scores sum to 99900, want 100000")); !strings.Contains(got, "合计校验") {
		t.Errorf("sum error is not explained: %q", got)
	}
	if _, err := RecognizeMahjongScores(nil); err == nil {
		t.Error("nil image: want error")
	}
	if _, err := RecognizeMahjongScores(image.NewRGBA(image.Rect(0, 0, 10, 10))); err == nil {
		t.Error("tiny image: want error")
	}
	blank := image.NewRGBA(image.Rect(0, 0, 800, 600))
	for i := 0; i < len(blank.Pix); i += 4 {
		blank.Pix[i] = 190
		blank.Pix[i+1] = 185
		blank.Pix[i+2] = 170
		blank.Pix[i+3] = 255
	}
	if _, err := RecognizeMahjongScores(blank); err == nil || !strings.Contains(err.Error(), "LCD") {
		t.Errorf("blank image error = %v, want LCD detection error", err)
	}
}
