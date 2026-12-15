"""Burndown del proyecto Your Way para la memoria (apartado 2.8, figura 18).

Lee las issues de GitHub con `gh`, toma de cada tarea (TASK-XX con milestone) los
puntos de su descripción y su fecha de cierre, y dibuja los puntos pendientes por
día frente a la línea ideal del 12 de noviembre al 13 de diciembre de 2026.

Uso, desde la raíz del repositorio y con `gh` autenticado:
    python3 -m venv /tmp/venv-burndown && /tmp/venv-burndown/bin/pip install matplotlib
    /tmp/venv-burndown/bin/python docs/diagramas/burndown.py

Escribe docs/diagramas/burndown.png e imprime la tabla de fin de sprint.
"""
import datetime as dt
import json
import pathlib
import re
import subprocess

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

INICIO = dt.date(2026, 11, 12)  # inicio del Sprint 1
FIN_IDEAL = dt.date(2026, 12, 13)  # fin del Sprint 5
FIN = dt.date(2026, 12, 15)  # cierre de la última tarea
INICIO_SPRINTS = {
    "S1": dt.date(2026, 11, 12),
    "S2": dt.date(2026, 11, 19),
    "S3": dt.date(2026, 11, 26),
    "S4": dt.date(2026, 12, 3),
    "S5": dt.date(2026, 12, 7),
}
CORTES = [
    ("Inicio (12 nov)", dt.date(2026, 11, 12)),
    ("Sprint 1 (18 nov)", dt.date(2026, 11, 18)),
    ("Sprint 2 (25 nov)", dt.date(2026, 11, 25)),
    ("Sprint 3 (2 dic)", dt.date(2026, 12, 2)),
    ("Sprint 4 (9 dic)", dt.date(2026, 12, 9)),
    ("Sprint 5 (13 dic)", dt.date(2026, 12, 13)),
    ("Cierre de la última tarea (15 dic)", FIN),
]
SALIDA = pathlib.Path(__file__).with_name("burndown.png")


def puntos(cuerpo: str) -> int:
    encontrado = re.search(r"(?i)puntos[^0-9]{0,20}([0-9]+)", cuerpo or "")
    if not encontrado:
        raise ValueError("Tarea sin puntos en la descripción")
    return int(encontrado.group(1))


def tareas() -> list[dict]:
    salida = subprocess.run(
        ["gh", "issue", "list", "--state", "all", "--limit", "500",
         "--json", "title,body,closedAt,milestone,state"],
        check=True, capture_output=True, text=True,
    ).stdout
    return [
        i for i in json.loads(salida)
        if i["milestone"] and re.match(r"TASK-\d+", i["title"])
    ]


def main() -> None:
    lista = tareas()
    total = sum(puntos(i["body"]) for i in lista)
    cerrados: dict[dt.date, int] = {}
    for i in lista:
        if i["state"] == "CLOSED":
            dia = dt.date.fromisoformat(i["closedAt"][:10])
            cerrados[dia] = cerrados.get(dia, 0) + puntos(i["body"])

    # Las tareas cerradas antes del Sprint 1 no cuentan como pendientes al inicio.
    pendientes = total - sum(p for d, p in cerrados.items() if d < INICIO)
    al_inicio = pendientes
    dias = [INICIO + dt.timedelta(n) for n in range((FIN - INICIO).days + 2)]
    real = []
    for dia in dias:
        pendientes -= cerrados.get(dia, 0)
        real.append(pendientes)
    duracion = (FIN_IDEAL - INICIO).days
    ideal = [max(0.0, al_inicio * (1 - (d - INICIO).days / duracion)) for d in dias]

    print(f"{len(lista)} tareas, {total} puntos; {al_inicio} pendientes al inicio")
    for etiqueta, dia in CORTES:
        i = dias.index(dia)
        print(f"{etiqueta}: real {real[i]}, ideal {round(ideal[i])}")

    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10})
    fig, ax = plt.subplots(figsize=(8, 4.2), dpi=200)
    ax.plot(dias, ideal, color="#8a8a8a", lw=2, ls=(0, (4, 3)), label="Ideal")
    ax.plot(dias, real, color="#257de0", lw=2, label="Real", drawstyle="steps-post")
    for lado in ("top", "right"):
        ax.spines[lado].set_visible(False)
    for lado in ("left", "bottom"):
        ax.spines[lado].set_color("#c8c8c8")
    ax.tick_params(colors="#555555")
    ax.grid(axis="y", color="#ececec", lw=1)
    ax.set_axisbelow(True)
    for etiqueta, dia in INICIO_SPRINTS.items():
        ax.axvline(dia, color="#e0e0e0", lw=1, zorder=0)
        ax.text(dia + dt.timedelta(0.3), total * 1.02, etiqueta, color="#555555", fontsize=9)
    ax.set_ylim(0, total * 1.08)
    ax.set_xlim(INICIO, FIN + dt.timedelta(1))
    marcas = [dt.date(2026, 11, d) for d in (12, 19, 26)] + [dt.date(2026, 12, d) for d in (3, 10, 15)]
    ax.set_xticks(marcas)
    ax.set_xticklabels([d.strftime("%d/%m") for d in marcas])
    ax.set_ylabel("Puntos de historia pendientes", color="#333333")
    ax.legend(frameon=False, loc="upper right", bbox_to_anchor=(1, 0.93))
    ax.set_title(f"Burndown del proyecto Your Way ({total} puntos, {len(lista)} tareas)",
                 loc="left", color="#1a1a1a", fontsize=11)
    fig.tight_layout()
    fig.savefig(SALIDA)
    print(f"Guardado en {SALIDA}")


if __name__ == "__main__":
    main()
