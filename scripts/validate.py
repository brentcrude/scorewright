import sys
import zipfile
from collections import defaultdict
from lxml import etree

DIVISIONS_CHECK = True


def validate_schema(path, schema):
    doc = etree.parse(path)
    ok = schema.validate(doc)
    if not ok:
        for error in schema.error_log:
            print(f"  SCHEMA {error.line}: {error.message}")
    return ok, doc


def check_measures(doc):
    problems = []
    for part in doc.findall("part"):
        part_id = part.get("id")
        divisions = None
        beats = None
        for measure in part.findall("measure"):
            number = measure.get("number")
            attr = measure.find("attributes")
            if attr is not None:
                if attr.find("divisions") is not None:
                    divisions = int(attr.find("divisions").text)
                if attr.find("time") is not None:
                    beats = int(attr.find("time/beats").text)
            if divisions is None or beats is None:
                continue

            bar = beats * divisions
            cursor = 0
            voice_cursor = 0
            seen_backup = False
            for element in measure:
                tag = element.tag
                if tag == "backup":
                    cursor -= int(element.find("duration").text)
                    if cursor < 0:
                        problems.append(f"{part_id} m{number}: backup underflow")
                    voice_cursor = cursor
                    seen_backup = True
                elif tag == "forward":
                    cursor += int(element.find("duration").text)
                    voice_cursor = cursor
                elif tag == "note":
                    duration = int(element.find("duration").text)
                    if element.find("chord") is None:
                        voice_cursor += duration
                        cursor = max(cursor, voice_cursor)
                    if element.find("rest") is not None and element.find("rest").get("measure") == "yes":
                        if duration != bar and not seen_backup:
                            problems.append(f"{part_id} m{number}: measure rest {duration} != {bar}")

            if not seen_backup and cursor != bar:
                problems.append(f"{part_id} m{number}: voice 1 spans {cursor}, expected {bar}")
            if seen_backup and voice_cursor > bar:
                problems.append(f"{part_id} m{number}: final voice overruns bar ({voice_cursor} > {bar})")
    return problems


def check_ties(doc):
    problems = []
    open_ties = defaultdict(int)
    for part in doc.findall("part"):
        for measure in part.findall("measure"):
            for note in measure.findall("note"):
                pitch = note.find("pitch")
                if pitch is None:
                    continue
                key = (
                    part.get("id"),
                    note.findtext("voice"),
                    "".join(pitch.itertext()),
                )
                start = note.find('tie[@type="start"]')
                stop = note.find('tie[@type="stop"]')
                if stop is not None:
                    if open_ties[key] == 0:
                        problems.append(f"tie stop without start: {key}")
                    else:
                        open_ties[key] -= 1
                if start is not None:
                    open_ties[key] += 1
                notations = note.find("notations")
                if notations is not None:
                    tied_start = notations.find('tied[@type="start"]') is not None
                    tied_stop = notations.find('tied[@type="stop"]') is not None
                    if tied_start != (start is not None) or tied_stop != (stop is not None):
                        problems.append(f"tie/notations mismatch: {key}")
    for key, count in open_ties.items():
        if count:
            problems.append(f"unclosed tie: {key}")
    return problems


def main():
    schema = etree.XMLSchema(etree.parse("out/schema/musicxml.xsd"))

    ok, doc = validate_schema("out/test.musicxml", schema)
    print("musicxml schema:", "PASS" if ok else "FAIL")

    if ok:
        problems = check_measures(doc) + check_ties(doc)
        print("musical checks:", "PASS" if not problems else "FAIL")
        for problem in problems:
            print("  ", problem)

    with zipfile.ZipFile("out/test.mxl") as archive:
        names = archive.namelist()
        bad = archive.testzip()
        print("mxl entries:", names, "crc:", "PASS" if bad is None else f"FAIL {bad}")
        container = etree.fromstring(archive.read("META-INF/container.xml"))
        rootfile = container.find(".//{urn:oasis:names:tc:opendocument:xmlns:container}rootfile")
        target = rootfile.get("full-path")
        print("mxl rootfile:", target, "present:", target in names)
        inner = etree.fromstring(archive.read(target))
        print("mxl inner schema:", "PASS" if schema.validate(inner) else "FAIL")

    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
