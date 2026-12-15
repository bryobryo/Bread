namespace Bread {
  export type Revision = { time: number; project: Project };
  export type DraftRecord = { id: string; versions: Revision[] };
  const libraryKey = 'bread.library.v1';
  const legacyKey = 'bread.project.v3';
  export const historyLimit = 10;
  export class DraftLibrary {
    records: DraftRecord[] = [];
    private raw: string | null = null;
    private readable = false;
    load(storage: Storage) {
      const raw = storage.getItem(libraryKey);
      if (raw === null) {
        const old = storage.getItem(legacyKey);
        if (old !== null)
          this.records = [{ id: id('draft'), versions: [{ time: 0, project: validate(JSON.parse(old)) }] }];
      } else {
        const data = JSON.parse(raw);
        if (!Array.isArray(data)) throw Error('草稿列表格式错误');
        const ids = new Set();
        this.records = data.map((row) => {
          if (
            typeof row.id !== 'string' ||
            !row.id ||
            ids.has(row.id) ||
            !Array.isArray(row.versions) ||
            !row.versions.length
          )
            throw Error('草稿记录损坏');
          ids.add(row.id);
          return {
            id: row.id,
            versions: row.versions.map((v: Revision) => {
              if (!Number.isFinite(v.time)) throw Error('版本时间无效');
              return { time: v.time, project: validate(v.project) };
            }),
          };
        });
      }
      this.raw = raw;
      this.readable = true;
    }
    private write(storage: Storage, records: DraftRecord[]) {
      if (!this.readable) throw Error('草稿未能读取，已停止写入。请导出 JSON');
      if (storage.getItem(libraryKey) !== this.raw) throw Error('其他窗口已更改草稿。请导出 JSON 后刷新');
      const raw = JSON.stringify(records);
      if (raw !== this.raw) storage.setItem(libraryKey, raw);
      this.records = records;
      this.raw = raw;
    }
    save(storage: Storage, key: string, project: Project) {
      const versions = this.records.find((d) => d.id === key)?.versions ?? [];
      const same = versions.length && JSON.stringify(versions[0].project) === JSON.stringify(project);
      const updated = same
        ? versions
        : [{ time: Date.now(), project }, ...versions.slice(0, historyLimit - 1)];
      this.write(storage, [{ id: key, versions: updated }, ...this.records.filter((d) => d.id !== key)]);
    }
    remove(storage: Storage, key: string) {
      this.write(
        storage,
        this.records.filter((d) => d.id !== key),
      );
    }
  }
}
