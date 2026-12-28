import unittest
from unittest.mock import Mock
from .highlights import CaptionWord, Highlights, Selection, suggest


class HighlightTest(unittest.TestCase):
    def setUp(self):
        self.words = [CaptionWord(text=str(i), start_ms=i*1000, end_ms=(i+1)*1000)
                      for i in range(120)]
        self.client = Mock()

    def run_picks(self, *ranges, mode="vertical"):
        picks = [Selection(first=a, last=b, score=s, title="Teste", summary="Resumo",
                           rationale="Reação") for a, b, s in ranges]
        self.client.responses.parse.return_value.output_parsed = Highlights(clips=picks)
        return suggest(self.words, mode, client=self.client, model="mock")

    def test_overlap_score_and_order(self):
        clips = self.run_picks((60,119,99), (0,30,10), (5,34,80))
        self.assertEqual([c.start_ms for c in clips], [5000,60000])
        self.assertEqual(len(clips[0].captions), 30)

    def test_invalid(self):
        self.assertEqual(self.run_picks((0,28,80),(0,60,80),(5,200,99),(50,20,90)), [])

    def test_short_input(self):
        self.assertEqual(self.run_picks(mode="horizontal"), [])
        self.client.responses.parse.assert_not_called()

    def test_horizontal(self):
        self.words[-1].end_ms = 300000
        self.assertEqual(self.run_picks((0,119,90), mode="horizontal")[0].end_ms, 300000)

    def test_order(self):
        self.words.reverse()
        with self.assertRaises(ValueError):
            self.run_picks()
