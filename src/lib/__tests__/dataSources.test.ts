import { describe, expect, it } from "vitest";
import type { DataPoint, DataSource } from "../health/client";
import { addPoint, misnamedSources, nameFromPackage, sourceName, type SourceRecord } from "../health/dataSources";

const apple = (packageName: string, device?: DataSource["device"]): DataSource => ({ platform: "HEALTH_KIT", application: { packageName }, device });

describe("sourceName on Apple Health", () => {
  it("names a ring or band by the app that wrote its data", () => {
    expect(sourceName(apple("com.gdjztech.ringconn"), "heart rate")).toBe("RingConn");
    expect(sourceName(apple("com.ouraring.oura"), "sleep")).toBe("Oura");
    expect(sourceName(apple("com.whoop.iphone"), "HRV")).toBe("WHOOP");
  });

  it("names an app we have not listed from its package, or by the device Google names", () => {
    expect(nameFromPackage("com.example.ultrahuman")).toBe("Ultrahuman");
    expect(sourceName(apple("com.example.ultrahuman"), "sleep")).toBe("Ultrahuman");
    expect(sourceName(apple("com.garmin.connect.mobile", { displayName: "Forerunner 265", formFactor: "WATCH" }), "heart rate")).toBe("Forerunner 265");
  });

  it("still splits Apple's own data between the watch and the phone", () => {
    expect(sourceName(apple("com.apple.health"), "heart rate")).toBe("Apple Watch");
    expect(sourceName(apple("com.apple.health"), "steps")).toBe("iPhone");
    expect(sourceName(apple("com.apple.health", { displayName: "Apple Watch Ultra 2", formFactor: "WATCH" }), "workouts")).toBe("Apple Watch Ultra 2");
  });
});

describe("addPoint", () => {
  it("records RingConn data as a ring via Apple Health, not an Apple device", () => {
    const found = new Map<string, SourceRecord>();
    const pt = { dataSource: apple("com.gdjztech.ringconn"), heartRate: { sampleTime: { physicalTime: "2026-12-28T18:30:00Z" } } } as unknown as DataPoint;
    addPoint(found, pt, "heart rate");
    const [source] = [...found.values()];
    expect(source).toMatchObject({ name: "RingConn", kind: "ring", via: "Apple Health", manufacturer: null });
  });
});

describe("misnamedSources", () => {
  const row = (name: string, packageName: string) => ({ key: name.toLowerCase(), name, platform: "HEALTH_KIT", packageName });

  it("moves a ring saved as Apple Watch to its app's name, and leaves the iPhone alone", () => {
    const stored = [row("iPhone", "com.apple.health"), row("Apple Watch", "com.gdjztech.ringconn")];
    expect(misnamedSources(stored, [{ key: "iphone" }, { key: "ringconn" }])).toEqual([{ from: "apple watch", to: "ringconn", name: "RingConn" }]);
  });

  it("keeps an Apple Watch row that this read still found", () => {
    expect(misnamedSources([row("Apple Watch", "com.gdjztech.ringconn")], [{ key: "apple watch" }])).toEqual([]);
  });

  it("keeps rows Apple's own apps created", () => {
    expect(misnamedSources([row("Apple Watch", "com.apple.health.ABC123")], [])).toEqual([]);
  });
});
