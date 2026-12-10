package share

import (
	"encoding/base64"
	"strings"
	"testing"
)

func TestParseID(t *testing.T) {
	encoded := base64.RawURLEncoding.EncodeToString(make([]byte, 16))
	want := strings.Repeat("0", 32)
	for _, id := range []string{encoded, want} {
		got, err := parseID(id)
		if err != nil || got != want {
			t.Fatalf("parseID: got %q (%v)", got, err)
		}
	}
	for _, invalid := range []string{"", encoded + "=", encoded[:21] + "B", strings.Repeat("A", 32), strings.Repeat("g", 32)} {
		if _, err := parseID(invalid); err == nil {
			t.Errorf("accepted invalid ID %q", invalid)
		}
	}
}
