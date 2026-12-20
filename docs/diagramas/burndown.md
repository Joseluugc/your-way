# Burndown del proyecto

Gráfico de avance del proyecto para el apartado **2.8** de la memoria.

Lo genera [`burndown.py`](burndown.py) con matplotlib y lo exporta a [`burndown.png`](burndown.png). Los datos salen de las issues de GitHub: el script lee cada tarea `TASK-XX` con milestone, los puntos de su descripción y el día en que se cerró.

![Burndown del proyecto](burndown.png)

**Pie de figura:** *Figura 18. Burndown del proyecto: puntos de historia pendientes al final de cada día, del 12 de noviembre al 15 de diciembre de 2026.*

## Cómo leerlo

- La **línea azul** son los puntos que quedaban por cerrar al final de cada día. Baja en escalón cada vez que se cierra una issue, que coincide con la integración de su Pull Request.
- La **línea gris discontinua** es la ideal: baja de forma uniforme desde el inicio del Sprint 1 (12 de noviembre) hasta el final del Sprint 5 (13 de diciembre).
- Las **líneas verticales** marcan el inicio de cada sprint. El Sprint 5 empezó el 7 de diciembre, antes de que acabara el Sprint 4.
- La línea real empieza en 209 y no en 214 puntos porque las dos primeras tareas (5 puntos) se cerraron el 9 de noviembre, antes del primer sprint.
- El alcance creció durante el proyecto: las 15 tareas de los Sprints 4 y 5 se crearon el 7 de diciembre. El gráfico muestra el alcance final, no el que se conocía el primer día.

## Volver a generarlo

Desde la raíz del repositorio y con `gh` autenticado:

```bash
python3 -m venv /tmp/venv-burndown && /tmp/venv-burndown/bin/pip install matplotlib
/tmp/venv-burndown/bin/python docs/diagramas/burndown.py
```

Sobrescribe `burndown.png` e imprime los puntos pendientes al final de cada sprint, que son los de la tabla de la memoria.
