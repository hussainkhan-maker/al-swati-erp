// One screen that crashes no longer leaves a white page: the person sees a short message and a button to try again,
// and the error is written down for the Fixer (lib/errors).
import React from "react";
import { Pressable, Text, View } from "react-native";
import { reportError } from "../lib/errors";

type P = { name: string; children: React.ReactNode; lang?: string };
const WORDS: Record<string, [string, string]> = {
  en: ["This page had a problem. It has been reported and will be fixed.", "Try again"],
  ar: ["حدثت مشكلة في هذه الصفحة. تم إبلاغ الفريق وسيتم إصلاحها.", "حاول مرة أخرى"],
  ur: ["اس صفحے میں مسئلہ آیا۔ ٹیم کو خبر ہو گئی ہے، ٹھیک کر دیا جائے گا۔", "دوبارہ کوشش کریں"],
};

export default class Catch extends React.Component<P, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(e: unknown) { reportError("screen " + this.props.name, e); }
  componentDidUpdate(prev: P) { if (prev.name !== this.props.name && this.state.broken) this.setState({ broken: false }); }
  render() {
    if (!this.state.broken) return this.props.children;
    const [msg, btn] = WORDS[this.props.lang || "en"] || WORDS.en;
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 14 }}>
        <Text style={{ fontSize: 16, textAlign: "center", color: "#667080" }}>{msg}</Text>
        <Pressable onPress={() => this.setState({ broken: false })} style={{ paddingVertical: 10, paddingHorizontal: 18, borderRadius: 10, backgroundColor: "#0B2A4A" }}>
          <Text style={{ color: "#FFFFFF", fontWeight: "600" }}>{btn}</Text>
        </Pressable>
      </View>
    );
  }
}
