# Diagrama de navegación (UWE)

Modelo de navegación de Your Way en notación UWE: qué pantallas ve cada perfil y cómo se pasa de una a otra. Sale de las rutas de `app-eventos/src/app/` (`_layout.tsx` y `(tabs)/_layout.tsx`, con `Stack.Protected`/`Tabs.Protected`) y de las pestañas de `pestanasPorPerfil` (`src/domain/auth/roles.ts`).

| Estereotipo | Significado en la app |
|---|---|
| `«menu»` | Barra de pestañas de un perfil |
| `«navigation class»` | Pantalla que muestra datos |
| `«index»` | Lista de elementos que lleva a su ficha |
| `«process class»` | Pantalla o modal que ejecuta una acción (formulario, lectura NFC, reto) |
| `«navigation link»` / `«process link»` | Paso a una pantalla / a un proceso |

No aparece la pestaña `nfc` (prueba de concepto, solo en desarrollo). «Cerrar sesión» y «Abandonar evento» están en la cabecera de todas las pestañas: las guardas de las rutas llevan solas a Login o a Unirse.

```plantuml
@startuml navegacion
title Diagrama de navegación de Your Way (UWE)
skinparam classAttributeIconSize 0
hide empty members
hide circle
left to right direction

' ---------- Sin sesión y sin evento ----------
class "Login" as Login <<process class>>
class "Unirse al evento\n(código)" as Unirse <<process class>>
class "Unirse con QR" as UnirseQR <<process class>>
class "Valorar evento\nfinalizado" as ValorarEvento <<process class>>

' ---------- Menús por perfil ----------
class "Pestañas del organizador\n(ADMIN)" as MenuOrg <<menu>>
class "Pestañas del staff\n(STAFF)" as MenuStaff <<menu>>
class "Pestañas del asistente\n(ATTENDEE, VIP)" as MenuAsis <<menu>>
class "Pestañas del expositor\n(EXHIBITOR)" as MenuExpo <<menu>>

' ---------- Gestión ----------
class "Resumen" as Resumen <<navigation class>>
class "Crear evento" as CrearEvento <<process class>>
class "Editar evento" as EditarEvento <<process class>>
class "Premios de salida" as Premios <<process class>>
class "Miembros" as Miembros <<index>>
class "Cambiar rol" as CambiarRol <<process class>>
class "Puertas" as Puertas <<process class>>
class "Salida y premio" as Salida <<process class>>

' ---------- Compartidas ----------
class "Mapa" as Mapa <<navigation class>>
class "Estands y salas" as IndiceMapa <<index>>
class "Ficha del estand\no de la sala" as Ficha <<navigation class>>
class "Nuevo estand / sala\n(STAFF, ADMIN)" as NuevoEstand <<process class>>
class "Editor de reto\n(quiz o juego)" as EditorReto <<process class>>
class "Contactos" as Contactos <<index>>
class "Ficha del contacto" as FichaContacto <<navigation class>>
class "Lectura networking" as LecturaNetworking <<process class>>
class "Perfil" as Perfil <<navigation class>>
class "Mis datos" as MisDatos <<process class>>
class "Mi pulsera" as MiPulsera <<process class>>

' ---------- Asistente ----------
class "Pasaporte" as Pasaporte <<navigation class>>
class "Sellos" as Sellos <<index>>
class "Detalle del sello" as DetalleSello <<navigation class>>
class "Escáner" as Escaner <<process class>>
class "Reto del estand" as Reto <<process class>>
class "Valorar estand" as ValorarStand <<process class>>
class "Mi stand" as MiStand <<navigation class>>

' ---------- Enlaces ----------
Login --> Unirse : <<process link>>\nUSER sin evento
Login --> MenuOrg : <<navigation link>>\nADMIN
Login --> MenuStaff : <<navigation link>>\nSTAFF
Login --> MenuAsis : <<navigation link>>\nATTENDEE, VIP
Login --> MenuExpo : <<navigation link>>\nEXHIBITOR

Unirse --> UnirseQR : <<process link>>
Unirse --> ValorarEvento : <<process link>>
Unirse --> MenuStaff : <<navigation link>>\ncódigo de staff
Unirse --> MenuAsis : <<navigation link>>\ncódigo de asistentes
UnirseQR --> MenuAsis : <<navigation link>>

MenuOrg --> Resumen : <<navigation link>>
MenuOrg --> Mapa : <<navigation link>>
MenuOrg --> Puertas : <<process link>>
MenuOrg --> Miembros : <<navigation link>>
MenuOrg --> Perfil : <<navigation link>>

MenuStaff --> Resumen : <<navigation link>>
MenuStaff --> Mapa : <<navigation link>>
MenuStaff --> Puertas : <<process link>>
MenuStaff --> Contactos : <<navigation link>>
MenuStaff --> Perfil : <<navigation link>>

MenuAsis --> Pasaporte : <<navigation link>>
MenuAsis --> Escaner : <<process link>>
MenuAsis --> Mapa : <<navigation link>>
MenuAsis --> Contactos : <<navigation link>>
MenuAsis --> Perfil : <<navigation link>>

MenuExpo --> Pasaporte : <<navigation link>>
MenuExpo --> Escaner : <<process link>>
MenuExpo --> Mapa : <<navigation link>>
MenuExpo --> MiStand : <<navigation link>>
MenuExpo --> Contactos : <<navigation link>>
MenuExpo --> Perfil : <<navigation link>>

Resumen --> CrearEvento : <<process link>>\nADMIN sin evento
Resumen --> EditarEvento : <<process link>>\nsolo el organizador
Resumen --> Premios : <<process link>>
Resumen --> MiPulsera : <<process link>>\nSTAFF
Miembros --> CambiarRol : <<process link>>
Puertas --> Salida : <<process link>>

Mapa --> IndiceMapa : <<navigation link>>
IndiceMapa --> Ficha : <<navigation link>>
Mapa --> NuevoEstand : <<process link>>
Ficha --> EditorReto : <<process link>>\nSTAFF, ADMIN
NuevoEstand --> EditorReto : <<process link>>

Contactos --> LecturaNetworking : <<process link>>
Contactos --> FichaContacto : <<navigation link>>
Perfil --> MisDatos : <<process link>>

Pasaporte --> Sellos : <<navigation link>>
Sellos --> DetalleSello : <<navigation link>>
Pasaporte --> ValorarStand : <<process link>>
Pasaporte --> MiPulsera : <<process link>>
Escaner --> Reto : <<process link>>\nestand con reto
Escaner --> ValorarStand : <<process link>>\nsello nuevo
Reto --> Escaner : <<navigation link>>
MiStand --> EditorReto : <<process link>>
@enduml
```

*Figura X. Diagrama de navegación de Your Way en notación UWE: pestañas de cada perfil y pantallas a las que llevan.*
